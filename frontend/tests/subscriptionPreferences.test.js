import { expect, it } from "vitest";
import { editablePreferences, serializePreferences } from "../src/utils/subscriptionPreferences";

it("current preferences never send hidden conversion fields back to the API", () => {
  const value = editablePreferences({ name: "Name", subconvert_url: "legacy invalid URL", custom_template: "local content", use_default_template: 1 });
  expect(value).toEqual({ name: "Name" });
  expect(serializePreferences(value)).toEqual({ name: "Name" });
});
