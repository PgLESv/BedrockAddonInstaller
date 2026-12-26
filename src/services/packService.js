import { state, generatePackId } from '../core/state.js';
import { parseManifestSafe, detectPackType, generateRandomUUID } from '../parsers/manifest.js';
import { validateBedrockManifest, isValidVersion, toVersionArray } from '../parsers/manifestValidator.js';
import { isArchiveFile, isManifestFile, isMacJunk, decompressFile } from '../parsers/archive.js';
import { showToast } from '../utils/feedback.js';

const dirName = path => path.slice(0, path.lastIndexOf('/') + 1);
const baseName = path => path.split('/').pop();
const typeFromFolder = path => path.match(/(?:^|\/)(behavior|resource)_packs\//)?.[1];
const normalizeId = id => String(id || '').toLowerCase();
const packId = pack => normalizeId(pack.manifest?.header?.uuid);

// Um manifest recriado sem módulos ganha o módulo do tipo escolhido; sem isso o jogo recusa o pack
function addMissingModule(pack) {
    if (!pack.hasCorruptedManifest || pack.type === 'unknown' || pack.manifest.modules.length > 0) return;
    pack.manifest.modules.push({
        type: pack.type === 'resource' ? 'resources' : 'data',
        uuid: generateRandomUUID(),
        version: [1, 0, 0]
    });
}

async function readPackName(zip, rootPath, manifest, fallbackName) {
    const name = manifest.header?.name;
    if (name !== 'pack.name') return String(name || fallbackName);
    // "pack.name" é uma chave de tradução: o nome real fica no arquivo de idioma
    const lang = await zip.file(`${rootPath}texts/en_US.lang`)?.async('string');
    return lang?.match(/^\uFEFF?pack\.name=([^\t\r\n]+)/m)?.[1].trim() || fallbackName;
}

export async function extractPackFromZip(zip, manifestPath, options = {}) {
    const { suggestedType, fromWorld = false, fromNestedZip = false, fileName = '' } = options;

    const rootPath = dirName(manifestPath);
    const folderName = baseName(rootPath.slice(0, -1)) || fileName.replace(/\.[^.]+$/, '') || 'Addon';
    const rawContent = await zip.file(manifestPath).async('string');
    const { manifest, isCorrupted } = parseManifestSafe(rawContent, folderName);

    // O manifest fica fora de "files": a exportação grava a versão corrigida
    const files = {};
    await Promise.all(Object.values(zip.files)
        .filter(entry => !entry.dir && entry.name.startsWith(rootPath) && entry.name !== manifestPath)
        .map(async entry => { files[entry.name.slice(rootPath.length)] = await entry.async('blob'); }));

    const pack = {
        _id: generatePackId(),
        type: detectPackType(manifest) || typeFromFolder(manifestPath) || suggestedType || 'unknown',
        active: true,
        name: await readPackName(zip, rootPath, manifest, folderName),
        files,
        manifest,
        originalPath: fromWorld && !fromNestedZip ? rootPath : '',
        fromWorld,
        hasCorruptedManifest: isCorrupted
    };
    addMissingModule(pack);
    pack.validation = validateBedrockManifest(manifest);
    state.packs.push(pack);
    return pack;
}

// Extrai os packs dos caminhos informados e devolve os arquivos (manifests e zips) de onde eles vieram
export async function extractAllPacks(zip, paths, options = {}) {
    const manifests = paths.filter(isManifestFile);
    const archives = paths.filter(isArchiveFile);
    const packRoots = manifests.map(dirName);

    for (const path of archives) {
        try {
            const file = new File([await zip.file(path).async('blob')], baseName(path));
            await processAddonFile(file, {
                ...options,
                fromNestedZip: true,
                suggestedType: typeFromFolder(path) || options.suggestedType,
                // Um zip dentro da pasta de um pack pode ser só um anexo dele
                optional: packRoots.some(root => path.startsWith(root))
            });
        } catch (error) {
            console.error(`Erro ao ler ${path}:`, error);
            state.skipped.push({ name: path, reason: 'arquivo corrompido' });
        }
    }

    for (const path of manifests) {
        try {
            await extractPackFromZip(zip, path, options);
        } catch (error) {
            console.error(`Erro ao extrair ${path}:`, error);
            state.skipped.push({ name: path, reason: 'não foi possível ler este mod' });
        }
    }

    return [...manifests, ...archives];
}

export async function processAddonFile(file, options = {}) {
    try {
        const zip = await decompressFile(file);
        const paths = Object.keys(zip.files).filter(p => !zip.files[p].dir && !isMacJunk(p));
        const sources = await extractAllPacks(zip, paths, { ...options, fileName: file.name });
        if (sources.length === 0) throw new Error('nenhum manifest.json encontrado');
    } catch (error) {
        console.error(`Erro ao processar addon ${file.name}:`, error);
        if (!options.optional) state.skipped.push({ name: file.name, reason: error.message });
    }
}

const findPack = id => state.packs.find(p => p._id === id);

export function togglePackActivation(id, checked) {
    const pack = findPack(id);
    if (pack) pack.active = checked;
}

export function setAllPacksActive(active) {
    state.packs.forEach(pack => { pack.active = active; });
}

export function saveEditEssentials(id, uuid, versionStr) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(uuid)) {
        showToast('UUID inválido. Use o formato xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', 'error');
        return false;
    }
    if (!isValidVersion(versionStr)) {
        showToast('Versão inválida. Use o formato major.minor.patch (ex: 1.0.0)', 'error');
        return false;
    }
    const pack = findPack(id);
    if (!pack) {
        showToast('Pack não encontrado.', 'error');
        return false;
    }

    pack.manifest.header = pack.manifest.header || {};
    pack.manifest.header.uuid = uuid;
    pack.manifest.header.version = pack.manifest.format_version >= 3 ? versionStr : toVersionArray(versionStr);

    // Atualiza status de validação de schema
    pack.validation = validateBedrockManifest(pack.manifest);
    if (pack.validation.valid) {
        pack.hasCorruptedManifest = false;
    }

    showToast('Manifest atualizado com sucesso!', 'success');
    return true;
}

export function categorizeUnknownPack(id, type) {
    const pack = findPack(id);
    if (!pack || !type) return;
    pack.type = type;
    pack.originalPath = '';
    addMissingModule(pack);
    pack.validation = validateBedrockManifest(pack.manifest);
}

// Packs repetidos: [chave, packs][] com o mesmo UUID (ou o mesmo nome, quando não há UUID)
export function getDuplicateGroups() {
    const groups = new Map();
    for (const pack of state.packs) {
        const key = packId(pack) || `no-uuid:${pack.name}`;
        groups.set(key, [...(groups.get(key) || []), pack]);
    }
    return [...groups].filter(([, packs]) => packs.length > 1);
}

// choice: posição do único pack que fica ligado, 'all' ou 'none'
export function chooseDuplicate(groupKey, choice) {
    const group = getDuplicateGroups().find(([key]) => key === groupKey);
    group?.[1].forEach((pack, i) => { pack.active = choice === 'all' || String(i) === choice; });
}

export function dedupeActivation() {
    const groups = getDuplicateGroups();
    const wasActive = new Set(state.packs.filter(p => p.active));
    groups.forEach(([key]) => chooseDuplicate(key, '0'));
    state.dedupe = {
        changed: [...wasActive].filter(p => !p.active).length,
        groups: groups.length
    };
}

const packsForEntry = (entry, type) =>
    state.packs.filter(p => p.type === type && packId(p) && packId(p) === normalizeId(entry?.pack_id));

const sameVersion = (a, b) => isValidVersion(a) && isValidVersion(b) && String(toVersionArray(a)) === String(toVersionArray(b));

export function findPackForEntry(entry, type) {
    const packs = packsForEntry(entry, type);
    return packs.find(p => sameVersion(p.manifest.header.version, entry.version)) || packs[0];
}

// Itens da lista do mapa cujo mod não veio no arquivo (ex: instalado fora da pasta do mundo)
export function getExternalEntries(type) {
    return (state.worldData?.activation[type] || []).filter(entry => packsForEntry(entry, type).length === 0);
}

// Parte da lista original do mapa, para manter a ordem e os campos extras, e soma os packs novos
export function buildActivationList(type) {
    const pending = new Set(state.packs.filter(p =>
        p.type === type && p.active && packId(p) && isValidVersion(p.manifest.header.version)));
    const external = new Set(getExternalEntries(type));
    const list = [];
    // shortcut: a lista sempre recebe a versão como [1, 0, 0], mudar se o servidor exigir texto para format_version 3
    const add = (pack, entry) => {
        const { uuid, version } = pack.manifest.header;
        const keepVersion = sameVersion(entry?.version, version);
        list.push({ ...entry, pack_id: uuid, version: keepVersion ? entry.version : toVersionArray(version) });
        pending.delete(pack);
    };

    for (const entry of state.worldData?.activation[type] || []) {
        if (external.has(entry)) list.push(entry);
        else packsForEntry(entry, type).filter(p => pending.has(p)).forEach(p => add(p, entry));
    }
    pending.forEach(pack => add(pack));
    return list;
}

export function formatPacksJson(packs) {
    if (!packs || packs.length === 0) return '[\n\t\n]';
    return JSON.stringify(packs, null, '\t');
}
