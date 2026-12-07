// electron-builder 配置：提供 no-op 签名钩子，避免下载/解压 winCodeSign
// （沙箱与普通用户环境下 7za 无法创建符号链接导致打包失败）。
// 产物为「未签名便携版 exe」：双击即可运行，Windows 可能提示"未知发布者"，点"仍要运行"即可。
const pkg = require('./package.json');
const build = pkg.build || {};

// 图标复制到 asar 外的 resources/ 目录（Tray 无法从 asar 内加载图片）
build.extraResources = [
  { from: 'assets/icon.png', to: 'icon.png' },
  { from: 'assets/icon.ico', to: 'icon.ico' },
  // 歌曲放 asar 外：Chromium 的音频解码进程读不了 asar 内文件
  { from: 'songs', to: 'songs' },
];
// asar 内不再重复打包 songs，减小体积；同时排除测试脚本与交付文档
build.files = [
  '**/*',
  '!tools/**',
  '!实验三交付/**',
  '!LumiMusic项目汇报/**',
  '!.workbuddy/**',
  '!.cache/**',
  '!.slidep/**',
  '!.tmp_api/**',
  '!歌曲存放/**',        // 用户自己的音乐素材，不属于程序本体
  '!*.log',
  '!test-results.json',
  '!songs/**',
];

build.win = Object.assign({}, build.win, {
  sign: async (/* configuration */) => {
    // 不执行任何签名操作
    return;
  },
});

module.exports = build;
