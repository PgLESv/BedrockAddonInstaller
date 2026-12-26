(() => {
  // src/core/config.js
  var CONFIG = {
    // Navegadores não conseguem ler arquivos maiores que ~2 GB para a memória
    MAX_FILE_SIZE: 2 * 1024 * 1024 * 1024,
    MAX_FILES: 200,
    COMPRESSION_LEVEL: 6,
    SUPPORTED_EXTENSIONS: [".zip", ".mcpack", ".mcaddon", ".mcworld", ".tar", ".gz", ".tgz"]
  };

  // src/core/state.js
  var __packIdSeq = 0;
  function generatePackId() {
    return `pack_${Date.now()}_${__packIdSeq++}`;
  }
  var state = {
    // Em worldMode, o mapa é sempre uploadedFiles[0]
    uploadedFiles: [],
    worldMode: false,
    // { name, activation: { behavior, resource } }: listas de ativação originais do mapa (null se não existirem)
    worldData: null,
    // Cada pack tem type ('behavior' | 'resource' | 'unknown') e active (ligado/desligado)
    packs: [],
    // { name, reason } de tudo que não pôde ser lido
    skipped: [],
    dedupe: null
  };
  function resetProcessedAddons() {
    state.packs = [];
    state.skipped = [];
    state.worldData = null;
    state.dedupe = null;
  }
  function clearState() {
    state.uploadedFiles = [];
    state.worldMode = false;
    resetProcessedAddons();
  }

  // src/ui/elements.js
  var elements = {
    get dropZone() {
      return document.getElementById("dropZone");
    },
    get craftGrid() {
      return document.getElementById("craftGrid");
    },
    get fileInput() {
      return document.getElementById("fileInput");
    },
    get filesList() {
      return document.getElementById("filesList");
    },
    get actions() {
      return document.getElementById("actions");
    },
    get processBtn() {
      return document.getElementById("processBtn");
    },
    get clearBtn() {
      return document.getElementById("clearBtn");
    },
    get progressSection() {
      return document.getElementById("progressSection");
    },
    get progressFill() {
      return document.getElementById("progressFill");
    },
    get progressText() {
      return document.getElementById("progressText");
    },
    get resultsSection() {
      return document.getElementById("resultsSection");
    },
    get resultsStats() {
      return document.getElementById("resultsStats");
    },
    get downloadBtn() {
      return document.getElementById("downloadBtn");
    },
    get downloadBtnText() {
      return document.getElementById("downloadBtnText");
    },
    get packsActivation() {
      return document.getElementById("packsActivation");
    },
    get selectAllBtn() {
      return document.getElementById("selectAllBtn");
    },
    get deselectAllBtn() {
      return document.getElementById("deselectAllBtn");
    },
    get worldInfo() {
      return document.getElementById("worldInfo");
    },
    get worldName() {
      return document.getElementById("worldName");
    },
    get worldManagement() {
      return document.getElementById("worldManagement");
    },
    get additionalAddons() {
      return document.getElementById("additionalAddons");
    },
    get resultsTitle() {
      return document.getElementById("resultsTitle");
    },
    get activationTitle() {
      return document.getElementById("activationTitle");
    },
    get activationDescription() {
      return document.getElementById("activationDescription");
    }
  };

  // src/utils/formatters.js
  function formatFileSize(bytes) {
    if (bytes === 0) return "0 Bytes";
    if (!bytes || isNaN(bytes)) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + " " + sizes[i];
  }
  function truncateName(name, maxLen = 35) {
    if (!name || name.length <= maxLen) return name || "";
    const ext = name.lastIndexOf(".");
    const extension = ext > -1 ? name.slice(ext) : "";
    const baseName2 = ext > -1 ? name.slice(0, ext) : name;
    const truncLen = maxLen - extension.length - 3;
    return (truncLen > 0 ? baseName2.slice(0, truncLen) : baseName2) + "..." + extension;
  }
  function getFileKind(fileName) {
    if (/\.mcworld$/i.test(fileName)) return "world";
    return /\.(mcpack|mcaddon)$/i.test(fileName) ? "pack" : "archive";
  }

  // src/utils/feedback.js
  var toastTimeout = null;
  function showToast(message, type = "info", duration = 3e3) {
    let toast = document.querySelector(".toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "toast";
      document.body.appendChild(toast);
    }
    if (toastTimeout) clearTimeout(toastTimeout);
    toast.textContent = message;
    toast.className = `toast ${type}`;
    void toast.offsetHeight;
    toast.classList.add("show");
    toastTimeout = setTimeout(() => {
      toast.classList.remove("show");
    }, duration);
  }
  function hapticFeedback(type = "light") {
    if ("vibrate" in navigator) {
      const patterns = {
        light: [10],
        medium: [20],
        heavy: [30],
        success: [10, 50, 10],
        error: [50, 30, 50]
      };
      navigator.vibrate(patterns[type] || patterns.light);
    }
  }

  // src/utils/security.js
  function escapeHtml(str) {
    if (str === null || str === void 0) return "";
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function sanitizeFolderName(name) {
    return (name || "").replace(/[<>:"/\\|?*]/g, "_").replace(/\s+/g, " ").trim().substring(0, 100).replace(/[. ]+$/, "") || "Pack";
  }

  // src/parsers/manifestValidator.js
  function isValidVersion(version) {
    if (Array.isArray(version)) {
      return version.length === 3 && version.every((n) => Number.isInteger(n) && n >= 0);
    }
    return typeof version === "string" && /^\d+\.\d+\.\d+([-+][0-9A-Za-z.+-]+)?$/.test(version);
  }
  function toVersionArray(version) {
    return Array.isArray(version) ? version : version.split(/[-+]/)[0].split(".").map(Number);
  }
  function validateBedrockManifest(manifest) {
    const errors = [];
    const warnings = [];
    if (!manifest || typeof manifest !== "object") {
      return { valid: false, errors: ["Manifest n\xE3o \xE9 um objeto JSON v\xE1lido."], warnings: [] };
    }
    if (!manifest.format_version) {
      warnings.push('Campo "format_version" ausente (recomendado: 2).');
    }
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!manifest.header || typeof manifest.header !== "object") {
      errors.push('Bloco "header" ausente ou inv\xE1lido no manifest (o arquivo de registro do mod n\xE3o possui cabe\xE7alho).');
    } else {
      const header = manifest.header;
      if (!header.name) {
        errors.push('Nome do pacote ("header.name") ausente (o mod est\xE1 sem nome no manifest).');
      }
      if (!header.uuid) {
        errors.push('UUID do pacote ("header.uuid") ausente (o c\xF3digo de identidade do mod n\xE3o foi encontrado).');
      } else if (!uuidRegex.test(header.uuid)) {
        errors.push("UUID do cabe\xE7alho inv\xE1lido. O c\xF3digo de identifica\xE7\xE3o do mod deve estar no formato 8-4-4-4-12 (ex: 12345678-1234-1234-1234-123456789abc).");
      }
      if (!header.version) {
        errors.push('Vers\xE3o ("header.version") ausente no manifest.');
      } else if (!isValidVersion(header.version)) {
        errors.push('Vers\xE3o inv\xE1lida. O Minecraft exige 3 n\xFAmeros inteiros (ex: [1, 0, 0] ou "1.0.0").');
      }
      if (!header.min_engine_version) {
        warnings.push('"min_engine_version" ausente no header (indica para qual vers\xE3o do Minecraft o mod foi feito).');
      } else if (!isValidVersion(header.min_engine_version)) {
        warnings.push('"min_engine_version" deve ter 3 n\xFAmeros (ex: [1, 20, 0] ou "1.20.0").');
      }
    }
    if (!manifest.modules) {
      errors.push('Bloco "modules" ausente (o mod precisa declarar pelo menos um m\xF3dulo de c\xF3digo ou textura).');
    } else if (!Array.isArray(manifest.modules) || manifest.modules.length === 0) {
      errors.push('"modules" deve ser uma lista com pelo menos 1 m\xF3dulo definido.');
    } else {
      manifest.modules.forEach((mod, idx) => {
        if (!mod.type) {
          errors.push(`M\xF3dulo ${idx + 1} sem campo "type" (o jogo n\xE3o sabe se este m\xF3dulo \xE9 de comportamento ou textura).`);
        }
        if (!mod.uuid) {
          warnings.push(`M\xF3dulo ${idx + 1} sem "uuid" pr\xF3prio (recomendado ter identificador \xFAnico).`);
        } else if (!uuidRegex.test(mod.uuid)) {
          warnings.push(`UUID do m\xF3dulo ${idx + 1} \xE9 inv\xE1lido (formato de c\xF3digo incorreto).`);
        } else if (manifest.header?.uuid && mod.uuid.toLowerCase() === manifest.header.uuid.toLowerCase()) {
          errors.push(`UUID do m\xF3dulo ${idx + 1} \xE9 id\xEAntico ao UUID do header (cada parte do mod precisa de um c\xF3digo diferente, sen\xE3o o jogo n\xE3o carrega!).`);
        }
      });
    }
    return {
      valid: errors.length === 0,
      errors,
      warnings
    };
  }

  // src/parsers/manifest.js
  function removeJsonComments(jsonString) {
    if (!jsonString) return "";
    jsonString = jsonString.replace(/^[\uFEFF\uFFFE]+/, "");
    let result = "";
    let inString = false;
    let stringChar = "";
    let isEscaped = false;
    let i = 0;
    const len = jsonString.length;
    while (i < len) {
      const char = jsonString[i];
      const nextChar = i + 1 < len ? jsonString[i + 1] : "";
      if (inString) {
        if (isEscaped) {
          isEscaped = false;
          result += char;
        } else if (char === "\\") {
          isEscaped = true;
          result += char;
        } else if (char === stringChar) {
          inString = false;
          result += char;
        } else {
          const code = char.charCodeAt(0);
          if (code < 32 && char !== "\n" && char !== "\r" && char !== "	") {
            result += " ";
          } else {
            result += char;
          }
        }
        i++;
        continue;
      }
      if (char === '"' || char === "'") {
        inString = true;
        stringChar = char;
        result += char;
        i++;
      } else if (char === "/" && nextChar === "/") {
        i += 2;
        while (i < len && jsonString[i] !== "\n" && jsonString[i] !== "\r") {
          i++;
        }
      } else if (char === "/" && nextChar === "*") {
        i += 2;
        while (i + 1 < len && !(jsonString[i] === "*" && jsonString[i + 1] === "/")) {
          i++;
        }
        i += 2;
      } else {
        const code = char.charCodeAt(0);
        if (code < 32 && char !== "\n" && char !== "\r" && char !== "	") {
          result += " ";
        } else {
          result += char;
        }
        i++;
      }
    }
    result = result.replace(/,\s*([\]}])/g, "$1");
    return result;
  }
  function extractManifestEssentials(rawText) {
    try {
      const result = { uuid: null, version: null, modules: [] };
      if (!rawText) return result;
      const headerBlockMatch = rawText.match(/"header"\s*:\s*\{([\s\S]*?)\}/i);
      const scope = headerBlockMatch ? headerBlockMatch[1] : rawText;
      const uuidMatch = scope.match(/"uuid"\s*:\s*"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"/);
      if (uuidMatch) {
        result.uuid = uuidMatch[1];
      }
      const versionMatch = scope.match(/"version"\s*:\s*\[\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\]/);
      if (versionMatch) {
        result.version = [parseInt(versionMatch[1], 10), parseInt(versionMatch[2], 10), parseInt(versionMatch[3], 10)];
      }
      const modulesBlockMatch = rawText.match(/"modules"\s*:\s*\[([\s\S]*?)\]/i);
      if (modulesBlockMatch) {
        const modMatches = [...modulesBlockMatch[1].matchAll(/\{([\s\S]*?)\}/g)];
        for (const modMatch of modMatches) {
          const modContent = modMatch[1];
          const typeMatch = modContent.match(/"type"\s*:\s*"([^"]+)"/i);
          const modUuidMatch = modContent.match(/"uuid"\s*:\s*"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"/i);
          if (typeMatch) {
            result.modules.push({
              type: typeMatch[1],
              uuid: modUuidMatch ? modUuidMatch[1] : generateRandomUUID(),
              version: result.version || [1, 0, 0]
            });
          }
        }
      }
      return result;
    } catch (e) {
      return { uuid: null, version: null, modules: [] };
    }
  }
  function detectPackType(manifest) {
    if (!manifest || !Array.isArray(manifest.modules)) return null;
    for (const module of manifest.modules) {
      const type = (module.type || "").toLowerCase();
      if (type === "data" || type === "script" || type === "javascript" || type === "client_data") {
        return "behavior";
      }
      if (type === "resources" || type === "skin_pack") {
        return "resource";
      }
    }
    return null;
  }
  function generateRandomUUID() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : r & 3 | 8).toString(16);
    });
  }
  function parseManifestSafe(rawContent, fallbackName = "Addon Desconhecido") {
    const cleanRaw = (rawContent || "").replace(/^[\uFEFF\uFFFE]+/, "");
    let cleaned = removeJsonComments(cleanRaw);
    let manifest = null;
    let isCorrupted = false;
    try {
      manifest = JSON.parse(cleaned);
    } catch (err1) {
      try {
        const aggressive = cleaned.replace(/^[\uFEFF\uFFFE]+/, "").replace(/[\x00-\x09\x0B-\x0C\x0E-\x1F\x7F]/g, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        manifest = JSON.parse(aggressive);
      } catch (err2) {
        isCorrupted = true;
        const essentials = extractManifestEssentials(cleanRaw);
        manifest = {
          format_version: 2,
          header: {
            name: fallbackName,
            description: "Manifest recriado automaticamente",
            uuid: essentials.uuid || generateRandomUUID(),
            version: essentials.version || [1, 0, 0],
            min_engine_version: [1, 20, 0]
          },
          modules: essentials.modules
        };
      }
    }
    return { manifest, isCorrupted };
  }

  // src/parsers/archive.js
  function isArchiveFile(fileName) {
    return /\.(zip|mcpack|mcaddon|tar|gz|tgz)$/i.test(fileName || "");
  }
  function isManifestFile(path) {
    return /(^|\/)manifest\.json$/i.test(path);
  }
  function isMacJunk(path) {
    return /(^|\/)(__MACOSX\/|\._)/.test(path);
  }
  function readPaxPath(bytes, decoder) {
    let path = null;
    let pos = 0;
    while (pos < bytes.length) {
      const space = bytes.indexOf(32, pos);
      const length = parseInt(decoder.decode(bytes.subarray(pos, space)), 10);
      if (space < 0 || !(length > 0)) break;
      const record = decoder.decode(bytes.subarray(space + 1, pos + length - 1));
      if (record.startsWith("path=")) path = record.slice(5);
      pos += length;
    }
    return path;
  }
  function processTarFile(uint8Array) {
    const zip = new JSZip();
    const decoder = new TextDecoder("utf-8");
    const readText = (bytes) => decoder.decode(bytes).split("\0")[0].trim();
    let offset = 0;
    let longName = null;
    while (offset < uint8Array.length - 512) {
      const header = uint8Array.subarray(offset, offset + 512);
      offset += 512;
      if (header.every((byte) => byte === 0)) {
        if (uint8Array.subarray(offset, offset + 512).every((byte) => byte === 0)) break;
        continue;
      }
      const fileType = String.fromCharCode(header[156]);
      const fileSize = parseInt(readText(header.subarray(124, 136)), 8) || 0;
      if (offset + fileSize > uint8Array.length) {
        throw new Error("Arquivo TAR incompleto");
      }
      const content = uint8Array.subarray(offset, offset + fileSize);
      offset += Math.ceil(fileSize / 512) * 512;
      if (fileType === "L") {
        longName = readText(content);
        continue;
      }
      if (fileType === "x") {
        longName = readPaxPath(content, decoder) ?? longName;
        continue;
      }
      if (fileType === "g") continue;
      const prefix = readText(header.subarray(345, 500));
      const shortName = readText(header.subarray(0, 100));
      const fileName = longName ?? (prefix ? `${prefix}/${shortName}` : shortName);
      longName = null;
      if (!fileName || fileName.split("/").includes("..")) continue;
      const isFile = fileType === "0" || fileType === "\0";
      if (isFile && !fileName.endsWith("/")) {
        zip.file(fileName, content);
      }
    }
    return zip;
  }
  async function gunzip(file) {
    const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function decompressFile(file) {
    const fileName = file.name.toLowerCase();
    if (fileName.endsWith(".rar") || fileName.endsWith(".7z")) {
      throw new Error("arquivos .rar e .7z n\xE3o s\xE3o suportados, converta para .zip");
    }
    try {
      if (/\.(tar\.gz|tgz)$/.test(fileName)) return processTarFile(await gunzip(file));
      if (fileName.endsWith(".gz")) return await JSZip.loadAsync(await gunzip(file));
      if (fileName.endsWith(".tar")) return processTarFile(new Uint8Array(await file.arrayBuffer()));
      return await JSZip.loadAsync(file);
    } catch (error) {
      console.error(`Erro ao descompactar ${file.name}:`, error);
      const reason = /encrypted/i.test(error.message) ? "arquivo protegido por senha" : "arquivo corrompido ou em formato inv\xE1lido";
      throw new Error(reason, { cause: error });
    }
  }

  // src/services/packService.js
  var dirName = (path) => path.slice(0, path.lastIndexOf("/") + 1);
  var baseName = (path) => path.split("/").pop();
  var typeFromFolder = (path) => path.match(/(?:^|\/)(behavior|resource)_packs\//)?.[1];
  var normalizeId = (id) => String(id || "").toLowerCase();
  var packId = (pack) => normalizeId(pack.manifest?.header?.uuid);
  function addMissingModule(pack) {
    if (!pack.hasCorruptedManifest || pack.type === "unknown" || pack.manifest.modules.length > 0) return;
    pack.manifest.modules.push({
      type: pack.type === "resource" ? "resources" : "data",
      uuid: generateRandomUUID(),
      version: [1, 0, 0]
    });
  }
  async function readPackName(zip, rootPath, manifest, fallbackName) {
    const name = manifest.header?.name;
    if (name !== "pack.name") return String(name || fallbackName);
    const lang = await zip.file(`${rootPath}texts/en_US.lang`)?.async("string");
    return lang?.match(/^\uFEFF?pack\.name=([^\t\r\n]+)/m)?.[1].trim() || fallbackName;
  }
  async function extractPackFromZip(zip, manifestPath, options = {}) {
    const { suggestedType, fromWorld = false, fromNestedZip = false, fileName = "" } = options;
    const rootPath = dirName(manifestPath);
    const folderName = baseName(rootPath.slice(0, -1)) || fileName.replace(/\.[^.]+$/, "") || "Addon";
    const rawContent = await zip.file(manifestPath).async("string");
    const { manifest, isCorrupted } = parseManifestSafe(rawContent, folderName);
    const files = {};
    await Promise.all(Object.values(zip.files).filter((entry) => !entry.dir && entry.name.startsWith(rootPath) && entry.name !== manifestPath).map(async (entry) => {
      files[entry.name.slice(rootPath.length)] = await entry.async("blob");
    }));
    const pack = {
      _id: generatePackId(),
      type: detectPackType(manifest) || typeFromFolder(manifestPath) || suggestedType || "unknown",
      active: true,
      name: await readPackName(zip, rootPath, manifest, folderName),
      files,
      manifest,
      originalPath: fromWorld && !fromNestedZip ? rootPath : "",
      fromWorld,
      hasCorruptedManifest: isCorrupted
    };
    addMissingModule(pack);
    pack.validation = validateBedrockManifest(manifest);
    state.packs.push(pack);
    return pack;
  }
  async function extractAllPacks(zip, paths, options = {}) {
    const manifests = paths.filter(isManifestFile);
    const archives = paths.filter(isArchiveFile);
    const packRoots = manifests.map(dirName);
    for (const path of archives) {
      try {
        const file = new File([await zip.file(path).async("blob")], baseName(path));
        await processAddonFile(file, {
          ...options,
          fromNestedZip: true,
          suggestedType: typeFromFolder(path) || options.suggestedType,
          // Um zip dentro da pasta de um pack pode ser só um anexo dele
          optional: packRoots.some((root) => path.startsWith(root))
        });
      } catch (error) {
        console.error(`Erro ao ler ${path}:`, error);
        state.skipped.push({ name: path, reason: "arquivo corrompido" });
      }
    }
    for (const path of manifests) {
      try {
        await extractPackFromZip(zip, path, options);
      } catch (error) {
        console.error(`Erro ao extrair ${path}:`, error);
        state.skipped.push({ name: path, reason: "n\xE3o foi poss\xEDvel ler este mod" });
      }
    }
    return [...manifests, ...archives];
  }
  async function processAddonFile(file, options = {}) {
    try {
      const zip = await decompressFile(file);
      const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir && !isMacJunk(p));
      const sources = await extractAllPacks(zip, paths, { ...options, fileName: file.name });
      if (sources.length === 0) throw new Error("nenhum manifest.json encontrado");
    } catch (error) {
      console.error(`Erro ao processar addon ${file.name}:`, error);
      if (!options.optional) state.skipped.push({ name: file.name, reason: error.message });
    }
  }
  var findPack = (id) => state.packs.find((p) => p._id === id);
  function togglePackActivation(id, checked) {
    const pack = findPack(id);
    if (pack) pack.active = checked;
  }
  function setAllPacksActive(active) {
    state.packs.forEach((pack) => {
      pack.active = active;
    });
  }
  function saveEditEssentials(id, uuid, versionStr) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(uuid)) {
      showToast("UUID inv\xE1lido. Use o formato xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", "error");
      return false;
    }
    if (!isValidVersion(versionStr)) {
      showToast("Vers\xE3o inv\xE1lida. Use o formato major.minor.patch (ex: 1.0.0)", "error");
      return false;
    }
    const pack = findPack(id);
    if (!pack) {
      showToast("Pack n\xE3o encontrado.", "error");
      return false;
    }
    pack.manifest.header = pack.manifest.header || {};
    pack.manifest.header.uuid = uuid;
    pack.manifest.header.version = pack.manifest.format_version >= 3 ? versionStr : toVersionArray(versionStr);
    pack.validation = validateBedrockManifest(pack.manifest);
    if (pack.validation.valid) {
      pack.hasCorruptedManifest = false;
    }
    showToast("Manifest atualizado com sucesso!", "success");
    return true;
  }
  function categorizeUnknownPack(id, type) {
    const pack = findPack(id);
    if (!pack || !type) return;
    pack.type = type;
    pack.originalPath = "";
    addMissingModule(pack);
    pack.validation = validateBedrockManifest(pack.manifest);
  }
  function getDuplicateGroups() {
    const groups = /* @__PURE__ */ new Map();
    for (const pack of state.packs) {
      const key = packId(pack) || `no-uuid:${pack.name}`;
      groups.set(key, [...groups.get(key) || [], pack]);
    }
    return [...groups].filter(([, packs]) => packs.length > 1);
  }
  function chooseDuplicate(groupKey, choice) {
    const group = getDuplicateGroups().find(([key]) => key === groupKey);
    group?.[1].forEach((pack, i) => {
      pack.active = choice === "all" || String(i) === choice;
    });
  }
  function dedupeActivation() {
    const groups = getDuplicateGroups();
    const wasActive = new Set(state.packs.filter((p) => p.active));
    groups.forEach(([key]) => chooseDuplicate(key, "0"));
    state.dedupe = {
      changed: [...wasActive].filter((p) => !p.active).length,
      groups: groups.length
    };
  }
  var packsForEntry = (entry, type) => state.packs.filter((p) => p.type === type && packId(p) && packId(p) === normalizeId(entry?.pack_id));
  var sameVersion = (a, b) => isValidVersion(a) && isValidVersion(b) && String(toVersionArray(a)) === String(toVersionArray(b));
  function findPackForEntry(entry, type) {
    const packs = packsForEntry(entry, type);
    return packs.find((p) => sameVersion(p.manifest.header.version, entry.version)) || packs[0];
  }
  function getExternalEntries(type) {
    return (state.worldData?.activation[type] || []).filter((entry) => packsForEntry(entry, type).length === 0);
  }
  function buildActivationList(type) {
    const pending = new Set(state.packs.filter((p) => p.type === type && p.active && packId(p) && isValidVersion(p.manifest.header.version)));
    const external = new Set(getExternalEntries(type));
    const list = [];
    const add = (pack, entry) => {
      const { uuid, version } = pack.manifest.header;
      const keepVersion = sameVersion(entry?.version, version);
      list.push({ ...entry, pack_id: uuid, version: keepVersion ? entry.version : toVersionArray(version) });
      pending.delete(pack);
    };
    for (const entry of state.worldData?.activation[type] || []) {
      if (external.has(entry)) list.push(entry);
      else packsForEntry(entry, type).filter((p) => pending.has(p)).forEach((p) => add(p, entry));
    }
    pending.forEach((pack) => add(pack));
    return list;
  }
  function formatPacksJson(packs) {
    if (!packs || packs.length === 0) return "[\n	\n]";
    return JSON.stringify(packs, null, "	");
  }

  // src/ui/renderer.js
  var plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  var pixelIcon = (name) => `<svg class="px" aria-hidden="true"><use href="#px-${name}"/></svg>`;
  function updateActionsVisibility() {
    elements.actions.style.display = state.uploadedFiles.length > 0 ? "flex" : "none";
  }
  function updateProgress(percentage, text) {
    elements.progressFill.style.width = percentage + "%";
    elements.progressText.textContent = text;
  }
  function calculateTotalSize() {
    let total = 0;
    for (const pack of state.packs) {
      for (const blob of Object.values(pack.files)) {
        total += blob.size || 0;
      }
    }
    return total;
  }
  function renderCraftGrid() {
    elements.craftGrid.innerHTML = Array.from({ length: 9 }, (_, i) => {
      const file = state.uploadedFiles[i];
      return `<span class="slot">${file ? pixelIcon(getFileKind(file.name)) : ""}</span>`;
    }).join("");
  }
  function renderFilesList() {
    renderCraftGrid();
    elements.filesList.innerHTML = state.uploadedFiles.map((file, index) => {
      const safeName = escapeHtml(file.name);
      return `
        <div class="file-item" role="listitem">
            <span class="slot">${pixelIcon(getFileKind(file.name))}</span>
            <span class="file-name" title="${safeName}">${escapeHtml(truncateName(file.name))}</span>
            <span class="file-size">${formatFileSize(file.size)}</span>
            <button class="btn btn-small file-remove" data-index="${index}" aria-label="Remover ${safeName}">Remover</button>
        </div>`;
    }).join("");
  }
  function showResults() {
    elements.progressSection.style.display = "none";
    elements.resultsSection.style.display = "block";
    const total = state.packs.length;
    const isWorld = Boolean(state.worldData);
    elements.resultsTitle.textContent = total === 0 ? "Nenhum addon encontrado" : isWorld ? "Mapa carregado" : "Addons organizados";
    elements.worldInfo.style.display = isWorld ? "block" : "none";
    elements.worldManagement.style.display = isWorld ? "block" : "none";
    elements.worldName.textContent = state.worldData?.name || "";
    elements.activationTitle.textContent = isWorld ? "Escolha o que fica ligado neste mapa" : "Escolha o que fica ligado";
    const countType = (type) => state.packs.filter((p) => p.type === type).length;
    const unknown = countType("unknown");
    elements.resultsStats.textContent = total === 0 ? "Os arquivos enviados n\xE3o t\xEAm nenhum mod que a ferramenta consiga ler." : `${plural(total, "pack", "packs")} (${formatFileSize(calculateTotalSize())}): ${countType("behavior")} de comportamento e ${countType("resource")} de texturas` + (unknown > 0 ? `, ${unknown} para classificar.` : ".");
    renderActivationOptions();
  }
  function packVersion(pack) {
    const version = pack.manifest.header?.version;
    return isValidVersion(version) ? toVersionArray(version).join(".") : "";
  }
  var needsFix = (pack) => !pack.manifest.header?.uuid || !isValidVersion(pack.manifest.header.version);
  function renderAlerts(duplicates) {
    const alerts = [];
    if (state.skipped.length > 0) {
      alerts.push(`
            <div class="alert warning" role="alert">
                <strong>Confira antes de baixar (${state.skipped.length})</strong>
                <ul>${state.skipped.map((s) => `<li>${escapeHtml(s.name)}: ${escapeHtml(s.reason)}</li>`).join("")}</ul>
                <p>Mods que n\xE3o puderam ser lidos n\xE3o entram no download. Guarde uma c\xF3pia deles antes de apagar as pastas antigas.</p>
            </div>`);
    }
    const external = getExternalEntries("behavior").length + getExternalEntries("resource").length;
    if (external > 0) {
      alerts.push(`
            <div class="alert">
                <strong>${plural(external, "mod ligado neste mapa n\xE3o veio", "mods ligados neste mapa n\xE3o vieram")} no arquivo</strong>
                <p>Eles continuam na lista de ativa\xE7\xE3o, porque podem estar instalados fora da pasta do mundo.</p>
            </div>`);
    }
    const corrupted = state.packs.filter((p) => p.hasCorruptedManifest || needsFix(p)).length;
    if (corrupted > 0) {
      alerts.push(`
            <div class="alert warning">
                <strong>${plural(corrupted, "mod veio", "mods vieram")} com erro no manifest</strong>
                <p>Quando d\xE1 para recriar o arquivo, a corre\xE7\xE3o j\xE1 vai no pacote. Se o bot\xE3o "Corrigir UUID/Vers\xE3o" aparecer em um mod, preencha os dados que faltam.</p>
            </div>`);
    }
    if (duplicates.length > 0) {
      alerts.push(`
            <div class="alert warning">
                <strong>H\xE1 mods repetidos</strong>
                <p>Dois mods iguais ligados ao mesmo tempo podem travar o jogo. Escolha qual fica em cada grupo, ou deixe a ferramenta ligar s\xF3 o primeiro.</p>
                <button class="btn btn-small" id="btnDedupeAction">Ligar s\xF3 um por grupo</button>
                ${state.dedupe ? `<span class="dupe-status">${plural(state.dedupe.changed, "c\xF3pia desligada", "c\xF3pias desligadas")}</span>` : ""}
                ${duplicates.map(renderDuplicateGroup).join("")}
            </div>`);
    }
    return alerts.join("");
  }
  function describeCopy(pack, index) {
    const version = packVersion(pack);
    return [`c\xF3pia ${index + 1}`, version && `vers\xE3o ${version}`, pack.fromWorld && "j\xE1 no mapa"].filter(Boolean).join(", ");
  }
  function renderDuplicateGroup([key, packs], groupIndex) {
    const activeCount = packs.filter((p) => p.active).length;
    const selected = activeCount > 1 ? "all" : activeCount === 0 ? "none" : String(packs.findIndex((p) => p.active));
    const option = (value, label) => `
        <label class="dupe-option">
            <input type="radio" name="dupe_grp_${groupIndex}" value="${value}" ${value === selected ? "checked" : ""} data-group-key="${escapeHtml(key)}" class="dupe-radio">
            <span>${label}</span>
        </label>`;
    return `
        <fieldset class="dupe-group">
            <legend>${escapeHtml(packs[0].name)}, ${packs.length} c\xF3pias</legend>
            ${packs.map((p, i) => option(String(i), `${escapeHtml(p.name)} (${describeCopy(p, i)})`)).join("")}
            ${option("none", "Nenhuma")}
            ${option("all", "Todas, mesmo com risco de erro")}
        </fieldset>`;
  }
  function renderValidation({ errors, warnings }) {
    if (errors.length + warnings.length === 0) return "";
    const parts = [];
    if (errors.length > 0) parts.push(plural(errors.length, "erro", "erros"));
    if (warnings.length > 0) parts.push(plural(warnings.length, "aviso", "avisos"));
    return `
        <details class="validation ${errors.length > 0 ? "has-errors" : ""}">
            <summary>${parts.join(" e ")} no manifest</summary>
            <ul>${[...errors, ...warnings].map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>
        </details>`;
  }
  function renderPack(pack) {
    const id = pack._id;
    const header = pack.manifest.header;
    const version = packVersion(pack);
    const details = [
      pack.fromWorld ? "J\xE1 estava no mapa" : "Novo",
      version && `vers\xE3o ${version}`,
      pack.hasCorruptedManifest && "manifest recriado"
    ].filter(Boolean).join(", ");
    return `
        <div class="pack-item">
            <div class="pack-main-row">
                <label class="pack-checkbox" for="${id}">
                    <input type="checkbox" id="${id}" data-pack-id="${id}" class="pack-activation-check" ${pack.active ? "checked" : ""}>
                    <span class="pack-name">${escapeHtml(pack.name)}</span>
                    <span class="pack-details">${details}</span>
                    <span class="pack-uuid">${escapeHtml(header?.uuid || "Sem UUID")}</span>
                </label>
                <div class="pack-actions">
                    ${needsFix(pack) ? `<button type="button" class="btn btn-small btn-toggle-edit" data-editor-id="editor_${id}">Corrigir UUID/Vers\xE3o</button>` : ""}
                    <button type="button" class="btn btn-small btn-download-pack" data-pack-id="${id}" aria-label="Baixar ${escapeHtml(pack.name)} em .mcpack">Baixar .mcpack</button>
                </div>
            </div>
            ${pack.type === "unknown" ? `
            <div class="category-selector">
                <label for="category_${id}">O que este mod faz?</label>
                <select id="category_${id}" data-pack-id="${id}" class="select-category">
                    <option value="">Escolha o tipo</option>
                    <option value="behavior">Muda o comportamento: itens, criaturas, fun\xE7\xF5es</option>
                    <option value="resource">Muda o visual: texturas, modelos, sons</option>
                </select>
            </div>` : ""}
            ${renderValidation(pack.validation)}
            <div class="essentials-editor" id="editor_${id}" style="display:none">
                <label for="uuid_${id}">UUID</label>
                <input type="text" id="uuid_${id}" value="${escapeHtml(header?.uuid || "")}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
                <label for="version_${id}">Vers\xE3o</label>
                <input type="text" id="version_${id}" value="${version}" placeholder="1.0.0">
                <button type="button" class="btn btn-small btn-save-essentials" data-pack-id="${id}">Salvar corre\xE7\xE3o</button>
            </div>
        </div>`;
  }
  function renderPackGroup(type, title) {
    const packs = state.packs.filter((p) => p.type === type);
    if (packs.length === 0) return "";
    return `
        <section class="pack-group is-${type}">
            <h4>${title}</h4>
            ${packs.map(renderPack).join("")}
        </section>`;
  }
  function renderActivationOptions() {
    elements.packsActivation.innerHTML = renderAlerts(getDuplicateGroups()) + renderPackGroup("unknown", "Para classificar") + renderPackGroup("behavior", "Behavior Packs: o que os mods fazem") + renderPackGroup("resource", "Resource Packs: texturas e sons");
  }

  // src/services/worldService.js
  var WORLD_FILE = /(^|\/)(level\.dat|world_(behavior|resource)_packs\.json|db\/(current|manifest-\d+))$/i;
  var PACK_FOLDER = /^(?:.*?\/)?(?:behavior|resource|unknown)_packs\/[^/]+\//;
  async function checkIfIsWorld(file) {
    try {
      const zip = await decompressFile(file);
      return Object.keys(zip.files).some((path) => WORLD_FILE.test(path));
    } catch (error) {
      console.warn("Erro ao verificar se \xE9 mundo:", error);
      return false;
    }
  }
  async function readActivationList(zip, paths, type) {
    const path = paths.find((p) => p.split("/").pop() === `world_${type}_packs.json`);
    if (!path) return null;
    try {
      const list = JSON.parse(removeJsonComments(await zip.file(path).async("string")));
      if (!Array.isArray(list)) throw new Error("n\xE3o \xE9 uma lista");
      return list;
    } catch (error) {
      console.error(`Erro ao ler ${path}:`, error);
      state.skipped.push({ name: path, reason: "lista de ativa\xE7\xE3o ileg\xEDvel, ent\xE3o todos os mods dela foram marcados" });
      return null;
    }
  }
  async function processWorld(worldFile) {
    const zip = await decompressFile(worldFile);
    const paths = Object.keys(zip.files).filter((p) => !zip.files[p].dir && !isMacJunk(p));
    const activation = {
      behavior: await readActivationList(zip, paths, "behavior"),
      resource: await readActivationList(zip, paths, "resource")
    };
    state.worldData = {
      name: worldFile.name.replace(/\.(mcworld|zip|tar\.gz|tgz|tar)$/i, ""),
      activation
    };
    const packPaths = paths.filter((p) => /(^|\/)(behavior|resource|unknown)_packs\//.test(p));
    const sources = await extractAllPacks(zip, packPaths, { fromWorld: true });
    const folderOf = (p) => p.match(PACK_FOLDER)?.[0];
    const readFolders = new Set(sources.map(folderOf));
    for (const folder of new Set(packPaths.map(folderOf))) {
      if (folder && !readFolders.has(folder)) {
        state.skipped.push({ name: folder, reason: "pasta sem manifest.json" });
      }
    }
    for (const [type, list] of Object.entries(activation)) {
      if (!list) continue;
      state.packs.filter((p) => p.type === type).forEach((p) => {
        p.active = false;
      });
      for (const entry of list) {
        const pack = findPackForEntry(entry, type);
        if (pack) pack.active = true;
      }
    }
  }

  // src/services/exportService.js
  function addPackFiles(folder, pack) {
    for (const [filePath, blob] of Object.entries(pack.files)) {
      folder.file(filePath, blob);
    }
    folder.file("manifest.json", JSON.stringify(pack.manifest, null, "	"));
  }
  function buildOrganizedZip() {
    const zip = new JSZip();
    const usedPaths = /* @__PURE__ */ new Set();
    const reserveFolder = (path) => {
      let unique = `${path}/`;
      for (let n = 2; usedPaths.has(unique.toLowerCase()); n++) unique = `${path}_${n}/`;
      usedPaths.add(unique.toLowerCase());
      return unique;
    };
    for (const pack of state.packs) {
      const worldPath = pack.originalPath.match(/(?:^|\/)((?:behavior|resource|unknown)_packs\/.+)\/$/)?.[1];
      const path = worldPath || `${pack.type}_packs/${sanitizeFolderName(pack.name)}`;
      addPackFiles(zip.folder(reserveFolder(path)), pack);
    }
    zip.file("world_behavior_packs.json", formatPacksJson(buildActivationList("behavior")));
    zip.file("world_resource_packs.json", formatPacksJson(buildActivationList("resource")));
    return zip;
  }
  function buildPackZip(pack) {
    const zip = new JSZip();
    addPackFiles(zip, pack);
    return zip;
  }
  async function saveZip(zip, fileName, onProgress) {
    const blob = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: CONFIG.COMPRESSION_LEVEL }
    }, onProgress);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  async function downloadOrganizedAddons() {
    const startTime = Date.now();
    const downloadBtn = elements.downloadBtn;
    try {
      downloadBtn.disabled = true;
      downloadBtn.classList.add("btn-loading");
      downloadBtn.innerHTML = "<span>Preparando...</span>";
      const timestamp = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      const fileName = state.worldData ? `${sanitizeFolderName(state.worldData.name)}_addons_${timestamp}.zip` : `minecraft_addons_${timestamp}.zip`;
      await saveZip(buildOrganizedZip(), fileName, (metadata) => {
        const percent = Math.round(metadata.percent);
        if (percent % 10 === 0) {
          downloadBtn.innerHTML = `<span>Compactando ${percent}%</span>`;
        }
      });
      const elapsed = ((Date.now() - startTime) / 1e3).toFixed(1);
      showToast(`Download conclu\xEDdo em ${elapsed}s`, "success");
      hapticFeedback("success");
    } catch (error) {
      console.error("Erro ao gerar ZIP:", error);
      showToast(`Erro ao gerar: ${error.message}`, "error", 5e3);
      hapticFeedback("error");
    } finally {
      downloadBtn.disabled = false;
      downloadBtn.classList.remove("btn-loading");
      downloadBtn.innerHTML = `<span id="downloadBtnText">Baixar Addons Organizados</span>`;
    }
  }
  async function downloadSinglePack(packId2) {
    const pack = state.packs.find((p) => p._id === packId2);
    if (!pack) {
      showToast("Pack n\xE3o encontrado.", "error");
      return;
    }
    try {
      showToast(`Gerando .mcpack para "${pack.name}"...`, "info", 2e3);
      const fileName = `${sanitizeFolderName(pack.name)}.mcpack`;
      await saveZip(buildPackZip(pack), fileName);
      showToast(`"${fileName}" baixado com sucesso!`, "success");
      hapticFeedback("success");
    } catch (error) {
      console.error("Erro ao baixar mcpack:", error);
      showToast(`Erro ao baixar pack: ${error.message}`, "error");
      hapticFeedback("error");
    }
  }

  // src/ui/events.js
  function validateFile(file) {
    const errors = [];
    if (file.size > CONFIG.MAX_FILE_SIZE) {
      errors.push(`Arquivo muito grande (tamanho m\xE1ximo suportado: ${formatFileSize(CONFIG.MAX_FILE_SIZE)}).`);
    }
    if (file.size === 0) {
      errors.push("O arquivo selecionado est\xE1 vazio (tamanho 0 bytes).");
    }
    const fileName = file.name.toLowerCase();
    const extension = fileName.substring(fileName.lastIndexOf("."));
    const isTarGz = fileName.endsWith(".tar.gz");
    const isValid = CONFIG.SUPPORTED_EXTENSIONS.includes(extension) || isTarGz;
    if (extension === ".rar" || extension === ".7z") {
      errors.push(`Arquivos ${extension} n\xE3o abrem direto no navegador. Extraia o conte\xFAdo antes usando o app ZArchiver (no celular) ou WinRAR (no PC) e envie como .zip ou .mcpack.`);
    } else if (!isValid) {
      errors.push(`Formato n\xE3o suportado: ${extension}. Envie apenas arquivos .mcpack, .mcaddon, .mcworld ou .zip.`);
    }
    return { valid: errors.length === 0, errors };
  }
  async function addFiles(files) {
    if (state.uploadedFiles.length + files.length > CONFIG.MAX_FILES) {
      showToast(`Voc\xEA pode enviar no m\xE1ximo ${CONFIG.MAX_FILES} arquivos por vez`, "error");
      return;
    }
    let addedCount = 0;
    let errorCount = 0;
    let replacedWorld = null;
    for (const file of files) {
      const validation = validateFile(file);
      if (!validation.valid) {
        console.warn(`${file.name}: ${validation.errors.join(", ")}`);
        showToast(`${file.name}: ${validation.errors[0]}`, "error");
        hapticFeedback("error");
        errorCount++;
        continue;
      }
      const fileName = file.name.toLowerCase();
      const isWorld = fileName.endsWith(".mcworld") || /\.(zip|tar|tar\.gz|tgz)$/.test(fileName) && await checkIfIsWorld(file);
      if (isWorld) {
        if (state.worldMode) replacedWorld = state.uploadedFiles.shift().name;
        state.uploadedFiles.unshift(file);
        state.worldMode = true;
        addedCount++;
      } else {
        const exists = state.uploadedFiles.some((f) => f.name === file.name && f.size === file.size);
        if (!exists) {
          state.uploadedFiles.push(file);
          addedCount++;
        }
      }
    }
    if (replacedWorld) {
      showToast(`S\xF3 \xE9 poss\xEDvel usar um mapa por vez: "${replacedWorld}" foi substitu\xEDdo por "${state.uploadedFiles[0].name}".`, "info", 6e3);
    } else if (addedCount > 0) {
      const count = state.uploadedFiles.length;
      showToast(`${count === 1 ? "1 arquivo na lista" : `${count} arquivos na lista`}. Agora clique em Processar Addons.`, "success", 3500);
    } else if (errorCount > 0) {
      showToast(errorCount === 1 ? "1 arquivo n\xE3o p\xF4de ser usado." : `${errorCount} arquivos n\xE3o puderam ser usados.`, "error");
    }
    renderFilesList();
    updateActionsVisibility();
  }
  function removeFile(index) {
    hapticFeedback("light");
    state.uploadedFiles.splice(index, 1);
    if (index === 0) state.worldMode = false;
    renderFilesList();
    updateActionsVisibility();
  }
  function clearFiles() {
    clearState();
    renderFilesList();
    updateActionsVisibility();
    elements.resultsSection.style.display = "none";
    elements.progressSection.style.display = "none";
  }
  async function processAddons() {
    if (state.uploadedFiles.length === 0) return;
    resetProcessedAddons();
    elements.progressSection.style.display = "block";
    elements.resultsSection.style.display = "none";
    elements.actions.style.display = "none";
    try {
      const totalFiles = state.uploadedFiles.length;
      for (let i = 0; i < totalFiles; i++) {
        const file = state.uploadedFiles[i];
        const progress = (i + 1) / totalFiles * 100;
        updateProgress(progress, `Processando arquivo ${i + 1} de ${totalFiles}: ${file.name}...`);
        if (state.worldMode && i === 0) {
          await processWorld(file);
        } else {
          await processAddonFile(file);
        }
      }
      showResults();
    } catch (error) {
      console.error("Erro ao processar addons:", error);
      showToast(`Ocorreu um erro ao processar: ${error.message}`, "error", 5e3);
      hapticFeedback("error");
      elements.progressSection.style.display = "none";
      elements.actions.style.display = "flex";
    }
  }
  async function handleAdditionalAddons(e) {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;
    try {
      elements.progressSection.style.display = "block";
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const progress = (i + 1) / files.length * 100;
        updateProgress(progress, `Adicionando ${file.name}...`);
        await processAddonFile(file);
      }
      updateProgress(100, "Processamento conclu\xEDdo!");
      setTimeout(() => {
        elements.progressSection.style.display = "none";
        showResults();
      }, 1e3);
    } catch (error) {
      console.error("Erro ao adicionar addons:", error);
      showToast(`Erro ao adicionar addons: ${error.message}`, "error");
      elements.progressSection.style.display = "none";
    }
    e.target.value = "";
  }
  function setupEventListeners() {
    const dropZone = elements.dropZone;
    const fileInput = elements.fileInput;
    let dragCounter = 0;
    dropZone.addEventListener("click", () => {
      hapticFeedback("light");
      fileInput.click();
    });
    dropZone.addEventListener("keydown", (e) => {
      if (e.target !== dropZone) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        hapticFeedback("light");
        fileInput.click();
      }
    });
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });
    dropZone.addEventListener("dragenter", (e) => {
      e.preventDefault();
      dragCounter++;
      dropZone.classList.add("drag-over");
    });
    dropZone.addEventListener("dragleave", (e) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter === 0) {
        dropZone.classList.remove("drag-over");
      }
    });
    dropZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dragCounter = 0;
      dropZone.classList.remove("drag-over");
      hapticFeedback("medium");
      await addFiles(Array.from(e.dataTransfer.files));
    });
    fileInput.addEventListener("change", (e) => {
      addFiles(Array.from(e.target.files));
      e.target.value = "";
    });
    elements.processBtn.addEventListener("click", () => {
      hapticFeedback("medium");
      processAddons();
    });
    elements.clearBtn.addEventListener("click", () => {
      hapticFeedback("light");
      clearFiles();
    });
    elements.downloadBtn.addEventListener("click", () => {
      hapticFeedback("success");
      downloadOrganizedAddons();
    });
    elements.selectAllBtn.addEventListener("click", () => {
      hapticFeedback("light");
      setAllPacksActive(true);
      renderActivationOptions();
    });
    elements.deselectAllBtn.addEventListener("click", () => {
      hapticFeedback("light");
      setAllPacksActive(false);
      renderActivationOptions();
    });
    elements.additionalAddons.addEventListener("change", handleAdditionalAddons);
    elements.filesList.addEventListener("click", (e) => {
      const btn = e.target.closest(".file-remove");
      if (btn && btn.dataset.index !== void 0) {
        removeFile(parseInt(btn.dataset.index, 10));
      }
    });
    elements.packsActivation.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest(".btn-toggle-edit");
      if (toggleBtn) {
        const editor = document.getElementById(toggleBtn.dataset.editorId);
        if (editor) {
          editor.style.display = editor.style.display === "none" ? "block" : "none";
        }
        return;
      }
      const downloadPackBtn = e.target.closest(".btn-download-pack");
      if (downloadPackBtn && downloadPackBtn.dataset.packId) {
        downloadSinglePack(downloadPackBtn.dataset.packId);
        return;
      }
      const saveBtn = e.target.closest(".btn-save-essentials");
      if (saveBtn) {
        const { packId: packId2 } = saveBtn.dataset;
        const uuid = document.getElementById(`uuid_${packId2}`)?.value?.trim();
        const version = document.getElementById(`version_${packId2}`)?.value?.trim();
        if (saveEditEssentials(packId2, uuid, version)) {
          renderActivationOptions();
        }
        return;
      }
      const dedupeBtn = e.target.closest("#btnDedupeAction");
      if (dedupeBtn) {
        dedupeActivation();
        renderActivationOptions();
        return;
      }
      const radio = e.target.closest(".dupe-radio");
      if (radio) {
        chooseDuplicate(radio.dataset.groupKey, radio.value);
        renderActivationOptions();
        return;
      }
    });
    elements.packsActivation.addEventListener("change", (e) => {
      const check = e.target.closest(".pack-activation-check");
      if (check) {
        togglePackActivation(check.dataset.packId, check.checked);
        if (document.querySelector(".dupe-group")) {
          renderActivationOptions();
          document.getElementById(check.id)?.focus();
        }
        return;
      }
      const select = e.target.closest(".select-category");
      if (select) {
        categorizeUnknownPack(select.dataset.packId, select.value);
        showResults();
        return;
      }
    });
  }

  // src/main.js
  document.addEventListener("DOMContentLoaded", () => {
    setupEventListeners();
    updateActionsVisibility();
    console.log("Bedrock Addon Installer inicializado com sucesso.");
    if ("serviceWorker" in navigator && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").then((reg) => {
          console.log("PWA Service Worker registrado:", reg.scope);
        }).catch((err) => {
          console.warn("Falha ao registrar Service Worker:", err);
        });
      });
    }
  });
})();
