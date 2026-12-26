import { CONFIG } from '../core/config.js';
import { state } from '../core/state.js';
import { sanitizeFolderName } from '../utils/security.js';
import { showToast, hapticFeedback } from '../utils/feedback.js';
import { buildActivationList, formatPacksJson } from './packService.js';
import { elements } from '../ui/elements.js';

function addPackFiles(folder, pack) {
    for (const [filePath, blob] of Object.entries(pack.files)) {
        folder.file(filePath, blob);
    }
    // Grava o manifest já corrigido, com o mesmo UUID que vai para a lista de ativação
    folder.file('manifest.json', JSON.stringify(pack.manifest, null, '\t'));
}

export function buildOrganizedZip() {
    const zip = new JSZip();
    // Em minúsculas porque o Windows junta pastas que só diferem em maiúsculas
    const usedPaths = new Set();

    const reserveFolder = (path) => {
        let unique = `${path}/`;
        for (let n = 2; usedPaths.has(unique.toLowerCase()); n++) unique = `${path}_${n}/`;
        usedPaths.add(unique.toLowerCase());
        return unique;
    };

    for (const pack of state.packs) {
        // Packs do mapa ficam na pasta original, sem o prefixo do mundo (ex: "Bedrock level/")
        const worldPath = pack.originalPath.match(/(?:^|\/)((?:behavior|resource|unknown)_packs\/.+)\/$/)?.[1];
        const path = worldPath || `${pack.type}_packs/${sanitizeFolderName(pack.name)}`;
        addPackFiles(zip.folder(reserveFolder(path)), pack);
    }

    zip.file('world_behavior_packs.json', formatPacksJson(buildActivationList('behavior')));
    zip.file('world_resource_packs.json', formatPacksJson(buildActivationList('resource')));
    return zip;
}

export function buildPackZip(pack) {
    const zip = new JSZip();
    addPackFiles(zip, pack);
    return zip;
}

async function saveZip(zip, fileName, onProgress) {
    const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: CONFIG.COMPRESSION_LEVEL }
    }, onProgress);

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

export async function downloadOrganizedAddons() {
    const startTime = Date.now();
    const downloadBtn = elements.downloadBtn;

    try {
        downloadBtn.disabled = true;
        downloadBtn.classList.add('btn-loading');
        downloadBtn.innerHTML = '<span>Preparando...</span>';

        const timestamp = new Date().toISOString().slice(0, 10);
        const fileName = state.worldData
            ? `${sanitizeFolderName(state.worldData.name)}_addons_${timestamp}.zip`
            : `minecraft_addons_${timestamp}.zip`;

        await saveZip(buildOrganizedZip(), fileName, (metadata) => {
            const percent = Math.round(metadata.percent);
            if (percent % 10 === 0) {
                downloadBtn.innerHTML = `<span>Compactando ${percent}%</span>`;
            }
        });

        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        showToast(`Download concluído em ${elapsed}s`, 'success');
        hapticFeedback('success');
    } catch (error) {
        console.error('Erro ao gerar ZIP:', error);
        showToast(`Erro ao gerar: ${error.message}`, 'error', 5000);
        hapticFeedback('error');
    } finally {
        downloadBtn.disabled = false;
        downloadBtn.classList.remove('btn-loading');
        downloadBtn.innerHTML = `<span id="downloadBtnText">Baixar Addons Organizados</span>`;
    }
}

export async function downloadSinglePack(packId) {
    const pack = state.packs.find(p => p._id === packId);
    if (!pack) {
        showToast('Pack não encontrado.', 'error');
        return;
    }

    try {
        showToast(`Gerando .mcpack para "${pack.name}"...`, 'info', 2000);
        const fileName = `${sanitizeFolderName(pack.name)}.mcpack`;
        await saveZip(buildPackZip(pack), fileName);
        showToast(`"${fileName}" baixado com sucesso!`, 'success');
        hapticFeedback('success');
    } catch (error) {
        console.error('Erro ao baixar mcpack:', error);
        showToast(`Erro ao baixar pack: ${error.message}`, 'error');
        hapticFeedback('error');
    }
}
