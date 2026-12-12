const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const service = require("../services/templateLibraryService");
const updates = require("../services/templateUpdateService");
const asyncHandler = require("../utils/asyncHandler");
const router = express.Router();
const send = (res, data) => res.json({ success: true, data });
router.post(
  "/test",
  asyncHandler(async (req, res) => {
    const { testRules } = require("../utils/templates/ruleTester");
    const ApiError = require("../utils/ApiError");
    try {
      send(
        res,
        testRules(
          await service.templateSnapshot(req.body.templateId),
          req.body,
        ),
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error.message);
    }
  }),
);
router.get(
  "/",
  asyncHandler(async (_req, res) => send(res, await service.listLibrary())),
);
router.get(
  "/notices",
  asyncHandler(async (_req, res) => {
    const dir = path.join(__dirname, "../resources/builtin");
    send(res, {
      readme: fs.readFileSync(path.join(dir, "README.txt"), "utf8"),
      licenses: ["ACL4SSR-LICENCE", "blackmatrix7-LICENSE", "OpenClash-LICENSE", "subconverter-LICENSE", "Custom-OpenClash-Rules-LICENSE"].map((file) => ({
        file,
        text: fs.readFileSync(path.join(dir, "sources", file), "utf8"),
      })),
    });
  }),
);
router.get(
  "/imports",
  asyncHandler(async (_req, res) => send(res, await service.listImports())),
);
router.get("/updates/:id", asyncHandler(async (req, res) => send(res, await updates.getUpdate(req.params.id))));
router.post(
  "/imports",
  asyncHandler(async (req, res) => {
    const job = await service.startImport(req.body || {});
    send(res, { id: job.id });
  }),
);
router.get(
  "/imports/:id",
  asyncHandler(async (req, res) =>
    send(res, await service.getImport(req.params.id)),
  ),
);
router.post(
  "/imports/:id/retry",
  asyncHandler(async (req, res) => {
    const job = await service.retryImport(req.params.id);
    send(res, { id: job.id });
  }),
);
router.post(
  "/imports/:id/commit",
  asyncHandler(async (req, res) =>
    send(res, await service.commitImport(req.params.id)),
  ),
);
router.get(
  "/templates/:id/export",
  asyncHandler(async (req, res) =>
    send(res, await service.templateSnapshot(req.params.id)),
  ),
);
router.post("/preview-group", asyncHandler(async (req, res) =>
  send(res, await service.previewGroup(req.body || {}))
));
for (const [route, kind] of [
  ["templates", "template"],
  ["rulesets", "ruleset"],
]) {
  router.post("/" + route + "/:id/update", asyncHandler(async (req, res) => {
    const job = await updates.startUpdate(kind, req.params.id, req.body?.revision);
    send(res, { id: job.id });
  }));
  router.get(
    "/" + route + "/:id",
    asyncHandler(async (req, res) => {
      const value = await service.getResource(kind, req.params.id);
      send(
        res,
        kind === "ruleset"
          ? { ...value, text: service.textForRules(value) }
          : { ...value, defaultUpdateUrl: service.defaultTemplateUpdateUrl(value) },
      );
    }),
  );
  router.post(
    "/" + route,
    asyncHandler(async (req, res) =>
      send(
        res,
        kind === "template"
          ? await service.saveTemplate(null, req.body)
          : await service.saveRuleSet(null, req.body),
      ),
    ),
  );
  router.put(
    "/" + route + "/:id",
    asyncHandler(async (req, res) =>
      send(
        res,
        kind === "template"
          ? await service.saveTemplate(req.params.id, req.body)
          : await service.saveRuleSet(req.params.id, req.body),
      ),
    ),
  );
  router.post(
    "/" + route + "/:id/copy",
    asyncHandler(async (req, res) =>
      send(res, await service.duplicateResource(kind, req.params.id)),
    ),
  );
  router.delete(
    "/" + route + "/:id",
    asyncHandler(async (req, res) => {
      await service.deleteResource(kind, req.params.id);
      send(res, null);
    }),
  );
}
router.post(
  "/rulesets/:id/disable-unsupported",
  asyncHandler(async (req, res) =>
    send(
      res,
      await service.disableUnsupported(req.params.id, req.body.revision),
    ),
  ),
);
module.exports = router;
