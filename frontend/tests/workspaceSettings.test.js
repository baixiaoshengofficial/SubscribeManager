import { describe, it, expect, vi, afterEach } from "vitest";
import { ref } from "vue";
import { useWorkspaceSettings } from "../src/composables/useWorkspaceSettings";
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const state = (revision, templateId = null) => ({
  data: {
    subscription: { path: "sample", name: "Sample" },
    revision,
    settings: { chains: [], rules: "", dns: true, templateId },
  },
});
afterEach(() => vi.useRealTimers());
describe("workspace settings concurrency", () => {
  it("acknowledging an autosave preserves the objects bound to an open editor", async () => {
    const path = ref("sample");
    const store = useWorkspaceSettings({ path, api: { saveWorkspace: async (_path, input) => ({ data: { ...state(1).data, settings: structuredClone(input.settings) } }) } });
    store.accept(state(0));
    store.settings.value.chains.push({ id: "editing", stages: [{ nodeIds: [] }] });
    const settings = store.settings.value, chain = settings.chains[0], stage = chain.stages[0];
    store.scheduleSave();
    await store.flushSettings();
    expect(store.settings.value).toBe(settings);
    expect(store.settings.value.chains[0]).toBe(chain);
    expect(chain.stages[0]).toBe(stage);
    store.dispose();
  });
  it("address changes and edits queued during a rename continue against the returned address", async () => {
    vi.useFakeTimers();
    const first = deferred(), path = ref("sample");
    let sent;
    const response = (address, input) => ({ data: { ...state(input.revision + 1).data, subscription: { path: address, ...input.preferences }, settings: input.settings } });
    const api = { saveWorkspace: vi.fn()
      .mockImplementationOnce((_path, input) => { sent = input; return first.promise; })
      .mockImplementationOnce(async (address, input) => response(address, input)) };
    const store = useWorkspaceSettings({ path, api });
    store.accept(state(0));
    store.address.value = "new-address";
    store.scheduleSave();
    const saving = store.flushSettings();
    store.preferences.value.name = "Changed during rename";
    store.scheduleSave();
    first.resolve(response("new-address", sent));
    await saving;
    expect(api.saveWorkspace.mock.calls[0][1].address).toBe("new-address");
    expect(api.saveWorkspace.mock.calls[1][0]).toBe("new-address");
    expect(api.saveWorkspace.mock.calls[1][1].preferences.name).toBe("Changed during rename");
    expect(path.value).toBe("new-address");
    expect(store.unsaved.value).toBe(false);
    store.dispose();
  });
  it("late mutation responses preserve pending edits and cannot roll the revision backward", () => {
    vi.useFakeTimers();
    const store = useWorkspaceSettings({ path: ref("sample"), api: {} });
    store.accept(state(2, "saved"));
    store.settings.value.templateId = "editing";
    store.scheduleSave();
    store.accept(state(2, "saved"));
    expect(store.settings.value.templateId).toBe("editing");
    expect(store.accept(state(1, "obsolete"))).toBe(false);
    expect(store.data.value.revision).toBe(2);
    store.dispose();
  });
  it("a delayed library refresh cannot erase a newly selected and saved template", async () => {
    vi.useFakeTimers();
    const read = deferred(),
      path = ref("sample");
    const api = {
      workspace: vi.fn(() => read.promise),
      saveWorkspace: vi.fn(async (_path, input) =>
        state(input.revision + 1, input.settings.templateId),
      ),
    };
    const store = useWorkspaceSettings({ path, api });
    store.accept(state(0));
    const refresh = store.refreshWorkspace();
    await Promise.resolve();
    store.settings.value.templateId = "new-template";
    store.scheduleSave();
    await store.flushSettings();
    read.resolve(state(0));
    expect(await refresh).toBe(false);
    expect(store.settings.value.templateId).toBe("new-template");
    expect(store.data.value.revision).toBe(1);
    store.dispose();
  });
  it("an edit made during a save is written afterward with the returned revision", async () => {
    vi.useFakeTimers();
    const first = deferred(),
      path = ref("sample");
    const api = {
      saveWorkspace: vi
        .fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(async (_path, input) =>
          state(2, input.settings.templateId),
        ),
    };
    const store = useWorkspaceSettings({ path, api });
    store.accept(state(0));
    store.settings.value.templateId = "first";
    store.scheduleSave();
    const saved = store.flushSettings();
    store.settings.value.templateId = "second";
    store.scheduleSave();
    first.resolve(state(1, "first"));
    await saved;
    expect(api.saveWorkspace).toHaveBeenNthCalledWith(
      2,
      "sample",
      expect.objectContaining({
        revision: 1,
        settings: expect.objectContaining({ templateId: "second" }),
      }),
    );
    expect(store.settings.value.templateId).toBe("second");
    expect(store.unsaved.value).toBe(false);
    store.dispose();
  });
  it("failed saves retain local edits, and reads for an abandoned subscription are ignored", async () => {
    vi.useFakeTimers();
    const path = ref("sample"),
      read = deferred();
    const api = {
      workspace: () => read.promise,
      saveWorkspace: vi.fn().mockRejectedValue(Error("revision conflict")),
    };
    const store = useWorkspaceSettings({ path, api });
    store.accept(state(0));
    const refresh = store.refreshWorkspace();
    await Promise.resolve();
    path.value = "other";
    read.resolve(state(0));
    expect(await refresh).toBe(false);
    path.value = "sample";
    store.settings.value.templateId = "keep";
    store.scheduleSave();
    await expect(store.flushSettings()).rejects.toThrow("revision conflict");
    expect(store.settings.value.templateId).toBe("keep");
    expect(store.unsaved.value).toBe(true);
    store.dispose();
  });
  it("subscription preferences and routing changes use one revision and preserve later edits", async () => {
    vi.useFakeTimers();
    const first = deferred();
    const response = (input) => ({ data: {
      ...state(input.revision + 1).data,
      subscription: { path: "sample", ...input.preferences },
      settings: input.settings,
    } });
    let sent;
    const api = { saveWorkspace: vi.fn()
      .mockImplementationOnce((_path, input) => { sent = input; return first.promise; })
      .mockImplementationOnce(async (_path, input) => response(input)) };
    const store = useWorkspaceSettings({ path: ref("sample"), api });
    store.accept(state(0));
    store.preferences.value.name = "First name";
    store.scheduleSave();
    const saving = store.flushSettings();
    store.preferences.value.name = "Last name";
    store.settings.value.rules = "DOMAIN-SUFFIX,example.com,DIRECT";
    store.scheduleSave();
    first.resolve(response(sent));
    await saving;
    expect(api.saveWorkspace.mock.calls[1][1]).toMatchObject({ revision: 1,
      preferences: { name: "Last name" },
      settings: { rules: "DOMAIN-SUFFIX,example.com,DIRECT" },
    });
    expect(store.preferences.value.name).toBe("Last name");
    expect(store.unsaved.value).toBe(false);
    store.dispose();
  });
  it("invalid or failed changes never report saved, and correcting input resumes autosave", async () => {
    vi.useFakeTimers();
    const api = { saveWorkspace: vi.fn(async (_path, input) => ({ data: {
      ...state(input.revision + 1).data,
      subscription: { path: "sample", ...input.preferences },
      settings: input.settings,
    } })) };
    const store = useWorkspaceSettings({ path: ref("sample"), api });
    store.accept(state(0));
    store.preferences.value.name = "";
    store.scheduleSave();
    await expect(store.flushSettings()).rejects.toThrow("订阅名称");
    expect(api.saveWorkspace).not.toHaveBeenCalled();
    expect(store.saveError.value.code).toBe("INVALID_PREFERENCES");
    expect(store.unsaved.value).toBe(true);
    store.preferences.value.name = "Fixed";
    store.scheduleSave();
    await vi.advanceTimersByTimeAsync(700);
    expect(store.saveError.value).toBeNull();
    expect(store.unsaved.value).toBe(false);
    expect(store.data.value.subscription.name).toBe("Fixed");
    store.dispose();
  });
});
