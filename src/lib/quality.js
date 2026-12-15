// Pure translation checks shared by page and background. No network or credentials.
(function (global) {
  'use strict';
  const COMMON = new Set(('a an the this these that those it its their our your his her we they you i ' +
    'and but or nor so yet because although however despite unless whereas therefore thus ' +
    'after before when while if then now here there today tomorrow yesterday ' +
    'hello world first second third good bad great new old most more less all any every each ' +
    'only even also not never always often sometimes can could will would should may might must ' +
    'be is are was were been being have has had do does did done ' +
    'in on at of to for from with without by as into over under between through ' +
    'english chinese french japanese korean german spanish russian ' +
    'spectacularly successfully importantly basically actually particularly effectively significantly ' +
    'failed fails failure success continue continues continuing translation translate').split(/\s+/));

  // Unambiguous technical/brand/format/protocol tokens that must never collide with ordinary English words.
  const TECHNICAL_PRESERVE = new Set((
    // File formats & media/dev extensions (without leading dot)
    'psd pdf svg png jpg jpeg gif webp avif bmp ico tif tiff heic heif ' +
    'mp3 mp4 wav flac aac ogg mkv mov avi webm m3u8 ' +
    'json jsonl yaml yml toml xml csv tsv html htm xhtml css scss sass wasm wasi ' +
    'docx xlsx pptx epub mobi rtf gzip bzip zstd dmg pkg apk ipa deb rpm exe msi dll dylib ' +
    'xcf indd cdr dwg dxf gltf glb fbx stl ttf otf woff woff2 ' +
    // Protocols, standards & unambiguous tech acronyms
    'http https ftp sftp ssh tls ssl tcp udp dns cdn vpn nat bgp ' +
    'smtp imap ldap saml oauth oidc jwt cors csrf xss sql nosql graphql grpc rpc ' +
    'api apis sdk sdks cli clis gui tui ide ides lsp mcp ' +
    'llm llms vlm rag sft rlhf lora qlora gguf onnx cuda rocm triton mlx ' +
    'cpu cpus gpu gpus tpu tpus npu npus fpga asic ram vram rom ssd nvme hdd ' +
    'usb hdmi pcie sata bios uefi wifi nfc gps ble iot mqtt rtsp webrtc hls ' +
    'drm hdr sdr oled amoled lcd dpi ppi fps rgb rgba hsl hsv cmyk yuv srgb ' +
    'utf ascii ansi posix regex cron semver uuid ulid sha hmac aes rsa ecdsa ' +
    'dom cssom xhr sse jsonrpc openapi swagger saas paas iaas cicd devops mlops sre sla slo ' +
    'kpi okr roi seo crm erp cms lms pdfjs mv3 ' +
    // Unambiguous platforms, tools, languages, frameworks & brands
    'github gitlab gitee bitbucket sourceforge stackoverflow npmjs pypi homebrew ' +
    'docker podman kubernetes kubectl helm terraform ansible nginx caddy haproxy envoy traefik ' +
    'postgres postgresql mysql mariadb sqlite mongodb redis valkey memcached kafka rabbitmq clickhouse duckdb elasticsearch opensearch ' +
    'supabase firebase vercel netlify cloudflare heroku aws gcp azure aliyun tencent huawei bytedance ' +
    'openai chatgpt anthropic claude deepseek qwen kimi moonshot zhipu glm minimax doubao seedream seedance gemini ' +
    'ollama vllm sglang llamacpp huggingface diffusers comfyui midjourney langchain langgraph llamaindex ' +
    'pytorch tensorflow jax keras numpy scipy pandas matplotlib sklearn jupyter conda miniconda mamba venv pyenv ' +
    'pip pipx poetry pdm ruff mypy pytest npm npx pnpm yarn bun deno nodejs nvm fnm ' +
    'typescript javascript ecmascript reactjs nextjs nuxt vuejs svelte sveltekit solidjs preact astro remix ' +
    'vite vitest webpack rollup esbuild swc babel eslint prettier tailwind tailwindcss shadcn radix ' +
    'prisma drizzle sequelize typeorm trpc zod axios fastify koa nestjs hono django fastapi pydantic uvicorn gunicorn celery ' +
    'golang rustup cargo rustc clippy llvm clang gcc cmake meson bazel gradle maven jvm jdk jre ' +
    'kotlin scala clojure elixir erlang haskell ocaml zig lua perl php composer laravel symfony ruby rails bundler ' +
    'bash zsh tmux vim neovim nvim emacs vscode vscodium xcode intellij pycharm webstorm goland clion datagrip ' +
    'android ios ipados macos watchos tvos visionos linux ubuntu debian fedora centos rhel alpine nixos archlinux gentoo freebsd openbsd wsl cygwin msys ' +
    'chrome chromium firefox webkit electron tauri capacitor cordova flutter reactnative swiftui uikit jetpack ' +
    'ffmpeg ffprobe imagemagick graphviz mermaid pandoc latex xelatex pdflatex lualatex bibtex typst markdown mdx obsidian ' +
    'figma adobe photoshop illustrator indesign lightroom acrobat autocad blender gimp inkscape krita davinci obs vlc ' +
    'spotify youtube youtu bilibili tiktok douyin wechat weixin weibo zhihu xiaohongshu feishu dingtalk ' +
    'telegram whatsapp reddit quora substack patreon kickstarter shopify paypal alipay airbnb uber tesla spacex ' +
    'nvidia amd intel qualcomm tsmc asml riscv aarch ' +
    'google microsoft amazon facebook instagram linkedin twitter ebay netflix disney sony nintendo playstation xbox ' +
    'arxiv biorxiv medrxiv pubmed doi orcid ieee acm neurips icml iclr cvpr acl emnlp aaai ijcai siggraph ' +
    'ietf rfc apache gpl lgpl agpl bsd mpl edutrans ' +
    'git svn mercurial curl wget ripgrep fzf htop btop lsof netstat tcpdump wireshark nmap openssl gpg pgp rsync scp chmod chown systemctl journalctl launchctl crontab grep awk sed xargs sudo whoami dotenv'
  ).split(/\s+/));

  const FILE_EXTS =
    'js|ts|mjs|cjs|jsx|tsx|py|rs|go|rb|php|java|kt|swift|cpp|hpp|cs|sh|zsh|bash|' +
    'json|jsonl|yaml|yml|toml|xml|html|htm|css|scss|sass|less|md|mdx|txt|csv|tsv|' +
    'pdf|doc|docx|xls|xlsx|ppt|pptx|psd|ai|eps|svg|png|jpg|jpeg|gif|webp|avif|bmp|ico|tif|tiff|heic|' +
    'mp3|mp4|wav|flac|mov|mkv|avi|webm|zip|tar|gz|bz2|xz|rar|7z|dmg|pkg|exe|msi|apk|ipa|deb|rpm|iso|bin|dll|so|dylib|wasm|' +
    'sql|db|sqlite|log|env|ini|cfg|conf|lock|bak|tmp|vue|svelte|astro|tex|bib|epub|mobi|' +
    'fig|sketch|xd|blend|obj|fbx|stl|glb|gltf|dwg|dxf|xcf|indd|cdr|kra|afphoto|afdesign|ttf|otf|woff|woff2';
  const BARE_DOMAIN_RE = /(?<![A-Za-z0-9@._-])(?:[A-Za-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ai|dev|app|co|cn|uk|eu|jp|de|fr|ca|au|me|tv|cc|gg|xyz|info|biz|tech|cloud|page|site|online|store|news|wiki|local)(?::\d{1,5})?(?:\/[^\s<>"'）)\]}，。；：、！？]*)?(?![A-Za-z0-9_-])/gi;
  const FILENAME_RE = new RegExp('(?<![A-Za-z0-9._-])[A-Za-z0-9_-]+\\.(?:' + FILE_EXTS + ')(?![A-Za-z0-9_-])', 'gi');

  function cleanProtected(text) {
    return String(text || '').normalize('NFC')
      .replace(/`[^`]*`/g, ' ')
      .replace(/\b(?:https?|ftp|chrome|file):\/\/[^\s<>"'）)\]}，。；：、！？]+|\bmailto:[^\s<>"'）)\]}，。；：、！？]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gi, ' ')
      .replace(BARE_DOMAIN_RE, ' ')
      .replace(/(?<![A-Za-z0-9])(?:\.\.?|~)?(?:\/[A-Za-z0-9_.-]+){2,}/g, ' ')
      .replace(FILENAME_RE, ' ')
      .replace(/(?<![A-Za-z0-9])\.[A-Za-z][A-Za-z0-9_-]{1,15}(?![A-Za-z0-9_-])/g, ' ')
      .replace(/(?<![A-Za-z0-9])--[A-Za-z][A-Za-z0-9_-]*/g, ' ')
      .replace(/(?<![A-Za-z0-9._-])@[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?/g, ' ')
      .replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, ' ')
      .replace(/\b[A-Za-z][A-Za-z0-9_.+-]*\d[A-Za-z0-9_.+-]*\b/g, ' ');
  }

  function latinWords(text) {
    return String(text || '').normalize('NFC').match(/[\p{Script=Latin}\p{M}]+(?:['’-][\p{Script=Latin}\p{M}]+)*/gu) || [];
  }

  function sourceWords(source) {
    const words = new Map();
    const record = w => {
      const key = w.toLowerCase();
      if (!words.has(key)) words.set(key, []);
      words.get(key).push(w);
    };
    for (const word of latinWords(cleanProtected(source))) {
      record(word);
      const base = word.replace(/['’]s$/i, '');
      if (base && base !== word) record(base);
    }
    return words;
  }

  function ordinary(word, variants) {
    const key = word.toLowerCase();
    if (COMMON.has(key)) return true;
    if (/^\p{Lu}{2,}$/u.test(word)) return false;
    if (/\p{Ll}\p{Lu}/u.test(word)) return false;
    if (TECHNICAL_PRESERVE.has(key)) return false;
    if (variants && variants.some(v => /\p{Ll}\p{Lu}/u.test(v) || /^\p{Lu}{2,}$/u.test(v))) return false;
    return variants ? variants.some(v => /^\p{Ll}/u.test(v)) : /^\p{Ll}/u.test(word);
  }

  function inspect(source, translation, ctx) {
    ctx = ctx || {};
    if (typeof translation !== 'string' || !translation.trim()) {
      return { ok: false, reason: '译文为空或格式错误', residualWords: [] };
    }
    if (!/^zh(?:-|$)/i.test(ctx.targetLang || '')) return { ok: true, residualWords: [] };
    const words = sourceWords(source), allowed = new Set();
    for (const term of ctx.terms || []) {
      for (const word of latinWords(term.to)) {
        allowed.add(word.toLowerCase());
      }
    }
    for (const word of ctx.preserveTerms || []) allowed.add(String(word).normalize('NFC').toLowerCase());
    const comparative = String(source || '').match(/\b(?:less|more)\s+likely\b/gi) || [];
    if (comparative.length === 1 && !/\b(?:not|no)\s+(?:less|more)\s+likely\b/i.test(source)) {
      if (/^less/i.test(comparative[0]) && /(?:更|更加|较)(?:有)?可能/.test(translation)) {
        return { ok: false, reason: '比较方向误译：less likely 不应译为更可能', residualWords: [] };
      }
      if (/^more/i.test(comparative[0]) && /更不可能/.test(translation) && !/(?:更|更加|较)(?:有)?可能/.test(translation)) {
        return { ok: false, reason: '比较方向误译：more likely 不应译为更不可能', residualWords: [] };
      }
    }
    const seasons = { winter: /冬/, summer: /夏|暑/, spring: /春/, autumn: /秋/, fall: /秋/ };
    for (const anchor of cleanProtected(source).match(/\b(?:[Tt]his|[Nn]ext|[Ll]ast)\s+(?:winter|summer|spring|autumn|fall)\b/g) || []) {
      const season = anchor.split(/\s+/).pop();
      if (!seasons[season].test(translation)) return { ok: false, reason: '时间信息漏译：' + anchor, residualWords: [] };
    }
    const residual = new Set();
    const rawWords = latinWords(cleanProtected(translation));
    for (const word of rawWords) {
      const key = word.toLowerCase(), variants = words.get(key);
      if (word.length >= 3 && !allowed.has(key) && ordinary(word, variants)) residual.add(word);
    }
    const sourceOrdinary = [...words.entries()].some(([key, variants]) => ordinary(key, variants));
    if (!/[\u3400-\u9fff]/.test(translation) && sourceOrdinary && !(rawWords.length && rawWords.every(w => allowed.has(w.toLowerCase())))) {
      return { ok: false, reason: '中文译文仍主要是原文', residualWords: [...residual] };
    }
    if (residual.size) return { ok: false, reason: '普通英文词漏译：' + [...residual].join(', '), residualWords: [...residual] };
    return { ok: true, residualWords: [] };
  }

  function classify(text, ctx) {
    text = String(text || ''); ctx = ctx || {};
    const compact = text.trim(), words = compact.match(/[A-Za-z]+/g) || [];
    const connectors = (compact.match(/\b(?:although|however|despite|unless|whereas|nevertheless|notwithstanding|only|not|yet)\b/gi) || []).length;
    const term = (ctx.terms || []).some(t => t.from && compact.toLowerCase().includes(String(t.from).toLowerCase()));
    const sentences = (compact.match(/[.!?](?:\s|$)/g) || []).length;
    const reported = /\b(?:said|says|claimed|claims|argued|argues|alleged|allegedly|reportedly|according to)\b/i.test(compact);
    const embedded = /\b(?:that|which|who|whom|whose|whether|because|while|when|what)\b/i.test(compact);
    if (compact.length >= (ctx.complexThreshold || 650) || connectors >= 2 || term || reported || /\b(?:press the advantage|stay the course|mowing the lawn|death spiral|good-faith)\b/i.test(compact)) return 'complex';
    if (compact.length <= (ctx.localThreshold || 220) && words.length <= 36 && sentences <= 2 && !connectors && !embedded && !/[;—“”]/.test(compact)) return 'local';
    return 'standard';
  }

  global.EduTransQuality = { inspect: inspect, classify: classify };
})(typeof self !== 'undefined' ? self : this);
