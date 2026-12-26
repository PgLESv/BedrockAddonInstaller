import { state } from '../core/state.js';
import { decompressFile, isMacJunk } from '../parsers/archive.js';
import { removeJsonComments } from '../parsers/manifest.js';
import { extractAllPacks, findPackForEntry } from './packService.js';

const WORLD_FILE = /(^|\/)(level\.dat|world_(behavior|resource)_packs\.json|db\/(current|manifest-\d+))$/i;
const PACK_FOLDER = /^(?:.*?\/)?(?:behavior|resource|unknown)_packs\/[^/]+\//;

export async function checkIfIsWorld(file) {
    try {
        const zip = await decompressFile(file);
        return Object.keys(zip.files).some(path => WORLD_FILE.test(path));
    } catch (error) {
        console.warn('Erro ao verificar se é mundo:', error);
        return false;
    }
}

async function readActivationList(zip, paths, type) {
    const path = paths.find(p => p.split('/').pop() === `world_${type}_packs.json`);
    if (!path) return null;
    try {
        const list = JSON.parse(removeJsonComments(await zip.file(path).async('string')));
        if (!Array.isArray(list)) throw new Error('não é uma lista');
        return list;
    } catch (error) {
        console.error(`Erro ao ler ${path}:`, error);
        state.skipped.push({ name: path, reason: 'lista de ativação ilegível, então todos os mods dela foram marcados' });
        return null;
    }
}

export async function processWorld(worldFile) {
    const zip = await decompressFile(worldFile);
    const paths = Object.keys(zip.files).filter(p => !zip.files[p].dir && !isMacJunk(p));
    const activation = {
        behavior: await readActivationList(zip, paths, 'behavior'),
        resource: await readActivationList(zip, paths, 'resource')
    };
    state.worldData = {
        name: worldFile.name.replace(/\.(mcworld|zip|tar\.gz|tgz|tar)$/i, ''),
        activation
    };

    const packPaths = paths.filter(p => /(^|\/)(behavior|resource|unknown)_packs\//.test(p));
    const sources = await extractAllPacks(zip, packPaths, { fromWorld: true });

    // Pastas de mods sem nenhum manifest não entram no zip final: o usuário precisa saber
    const folderOf = p => p.match(PACK_FOLDER)?.[0];
    const readFolders = new Set(sources.map(folderOf));
    for (const folder of new Set(packPaths.map(folderOf))) {
        if (folder && !readFolders.has(folder)) {
            state.skipped.push({ name: folder, reason: 'pasta sem manifest.json' });
        }
    }

    // Mantém ligado só o que já estava ligado no mapa
    for (const [type, list] of Object.entries(activation)) {
        if (!list) continue;
        state.packs.filter(p => p.type === type).forEach(p => { p.active = false; });
        for (const entry of list) {
            const pack = findPackForEntry(entry, type);
            if (pack) pack.active = true;
        }
    }
}
