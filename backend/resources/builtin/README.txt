内置模板为妙妙屋 V3 的 Fake IP 和 Redir Host。两份模板沿用原版的规则顺序和应用分组，规则随程序存放在本地。代理链在订阅里设置。

随程序提供的独立规则集会自动加入规则库，与导入、新建的规则集一起管理。用于订阅的规则由该订阅选用的模板决定。

来源提交、文件及 SHA-256 见 upstream-lock.json 和 source-manifest.json。ACL4SSR 和妙妙屋引用的 Custom_OpenClash_Rules 按 CC-BY-SA-4.0 提供，blackmatrix7 规则按 GPL-2.0 提供。妙妙屋项目在 README 声明 MIT；原文、许可和参考项目说明保存在 sources/。

仓库自带的模板和规则集首次启动时加入本地库，使用相同的编辑、更新和删除操作。生成订阅使用本地规则。更新失败时保留原有内容，程序升级也保留已保存的修改和删除结果。

重建：node scripts/build-builtin-presets.cjs，使用锁定提交和本地缓存。
更新快照：node scripts/build-builtin-presets.cjs --refresh，获取来源仓库的当前分支提交后重新打包。
