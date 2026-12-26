import { CONFIG } from '../core/config.js';
import { state, clearState, resetProcessedAddons } from '../core/state.js';
import { elements } from './elements.js';
import { formatFileSize } from '../utils/formatters.js';
import { showToast, hapticFeedback } from '../utils/feedback.js';
import { renderFilesList, updateActionsVisibility, updateProgress, showResults, renderActivationOptions } from './renderer.js';
import { checkIfIsWorld, processWorld } from '../services/worldService.js';
import {
    processAddonFile,
    togglePackActivation,
    saveEditEssentials,
    dedupeActivation,
    chooseDuplicate,
    categorizeUnknownPack,
    setAllPacksActive
} from '../services/packService.js';
import { downloadOrganizedAddons, downloadSinglePack } from '../services/exportService.js';

export function validateFile(file) {
    const errors = [];
    if (file.size > CONFIG.MAX_FILE_SIZE) {
        errors.push(`Arquivo muito grande (tamanho máximo suportado: ${formatFileSize(CONFIG.MAX_FILE_SIZE)}).`);
    }
    if (file.size === 0) {
        errors.push('O arquivo selecionado está vazio (tamanho 0 bytes).');
    }
    const fileName = file.name.toLowerCase();
    const extension = fileName.substring(fileName.lastIndexOf('.'));
    const isTarGz = fileName.endsWith('.tar.gz');
    const isValid = CONFIG.SUPPORTED_EXTENSIONS.includes(extension) || isTarGz;
    if (extension === '.rar' || extension === '.7z') {
        errors.push(`Arquivos ${extension} não abrem direto no navegador. Extraia o conteúdo antes usando o app ZArchiver (no celular) ou WinRAR (no PC) e envie como .zip ou .mcpack.`);
    } else if (!isValid) {
        errors.push(`Formato não suportado: ${extension}. Envie apenas arquivos .mcpack, .mcaddon, .mcworld ou .zip.`);
    }
    return { valid: errors.length === 0, errors };
}

export async function addFiles(files) {
    if (state.uploadedFiles.length + files.length > CONFIG.MAX_FILES) {
        showToast(`Você pode enviar no máximo ${CONFIG.MAX_FILES} arquivos por vez`, 'error');
        return;
    }

    let addedCount = 0;
    let errorCount = 0;
    let replacedWorld = null;

    for (const file of files) {
        const validation = validateFile(file);
        if (!validation.valid) {
            console.warn(`${file.name}: ${validation.errors.join(', ')}`);
            showToast(`${file.name}: ${validation.errors[0]}`, 'error');
            hapticFeedback('error');
            errorCount++;
            continue;
        }

        const fileName = file.name.toLowerCase();
        const isWorld = fileName.endsWith('.mcworld') ||
            (/\.(zip|tar|tar\.gz|tgz)$/.test(fileName) && await checkIfIsWorld(file));

        if (isWorld) {
            // Só cabe um mapa por vez, sempre na primeira posição; os mods já enviados continuam na lista
            if (state.worldMode) replacedWorld = state.uploadedFiles.shift().name;
            state.uploadedFiles.unshift(file);
            state.worldMode = true;
            addedCount++;
        } else {
            const exists = state.uploadedFiles.some(f => f.name === file.name && f.size === file.size);
            if (!exists) {
                state.uploadedFiles.push(file);
                addedCount++;
            }
        }
    }

    if (replacedWorld) {
        showToast(`Só é possível usar um mapa por vez: "${replacedWorld}" foi substituído por "${state.uploadedFiles[0].name}".`, 'info', 6000);
    } else if (addedCount > 0) {
        const count = state.uploadedFiles.length;
        showToast(`${count === 1 ? '1 arquivo na lista' : `${count} arquivos na lista`}. Agora clique em Processar Addons.`, 'success', 3500);
    } else if (errorCount > 0) {
        showToast(errorCount === 1 ? '1 arquivo não pôde ser usado.' : `${errorCount} arquivos não puderam ser usados.`, 'error');
    }

    renderFilesList();
    updateActionsVisibility();
}

export function removeFile(index) {
    hapticFeedback('light');
    state.uploadedFiles.splice(index, 1);
    if (index === 0) state.worldMode = false; // o mapa é sempre o primeiro arquivo
    renderFilesList();
    updateActionsVisibility();
}

export function clearFiles() {
    clearState();
    renderFilesList();
    updateActionsVisibility();
    elements.resultsSection.style.display = 'none';
    elements.progressSection.style.display = 'none';
}

export async function processAddons() {
    if (state.uploadedFiles.length === 0) return;
    resetProcessedAddons();

    elements.progressSection.style.display = 'block';
    elements.resultsSection.style.display = 'none';
    elements.actions.style.display = 'none';

    try {
        const totalFiles = state.uploadedFiles.length;
        for (let i = 0; i < totalFiles; i++) {
            const file = state.uploadedFiles[i];
            const progress = ((i + 1) / totalFiles) * 100;
            updateProgress(progress, `Processando arquivo ${i + 1} de ${totalFiles}: ${file.name}...`);
            if (state.worldMode && i === 0) {
                await processWorld(file);
            } else {
                await processAddonFile(file);
            }
        }
        showResults();
    } catch (error) {
        console.error('Erro ao processar addons:', error);
        showToast(`Ocorreu um erro ao processar: ${error.message}`, 'error', 5000);
        hapticFeedback('error');
        elements.progressSection.style.display = 'none';
        elements.actions.style.display = 'flex';
    }
}

export async function handleAdditionalAddons(e) {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    try {
        elements.progressSection.style.display = 'block';
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const progress = ((i + 1) / files.length) * 100;
            updateProgress(progress, `Adicionando ${file.name}...`);
            await processAddonFile(file);
        }
        updateProgress(100, 'Processamento concluído!');
        setTimeout(() => {
            elements.progressSection.style.display = 'none';
            showResults();
        }, 1000);
    } catch (error) {
        console.error('Erro ao adicionar addons:', error);
        showToast(`Erro ao adicionar addons: ${error.message}`, 'error');
        elements.progressSection.style.display = 'none';
    }
    e.target.value = '';
}

export function setupEventListeners() {
    // Drop zone
    const dropZone = elements.dropZone;
    const fileInput = elements.fileInput;
    let dragCounter = 0;

    dropZone.addEventListener('click', () => {
        hapticFeedback('light');
        fileInput.click();
    });

    dropZone.addEventListener('keydown', (e) => {
        if (e.target !== dropZone) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            hapticFeedback('light');
            fileInput.click();
        }
    });

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    dropZone.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragCounter++;
        dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        dragCounter--;
        if (dragCounter === 0) {
            dropZone.classList.remove('drag-over');
        }
    });

    dropZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        dragCounter = 0;
        dropZone.classList.remove('drag-over');
        hapticFeedback('medium');
        await addFiles(Array.from(e.dataTransfer.files));
    });

    fileInput.addEventListener('change', (e) => {
        addFiles(Array.from(e.target.files));
        e.target.value = '';
    });

    // Action buttons
    elements.processBtn.addEventListener('click', () => {
        hapticFeedback('medium');
        processAddons();
    });

    elements.clearBtn.addEventListener('click', () => {
        hapticFeedback('light');
        clearFiles();
    });

    elements.downloadBtn.addEventListener('click', () => {
        hapticFeedback('success');
        downloadOrganizedAddons();
    });

    elements.selectAllBtn.addEventListener('click', () => {
        hapticFeedback('light');
        setAllPacksActive(true);
        renderActivationOptions();
    });

    elements.deselectAllBtn.addEventListener('click', () => {
        hapticFeedback('light');
        setAllPacksActive(false);
        renderActivationOptions();
    });

    elements.additionalAddons.addEventListener('change', handleAdditionalAddons);

    // Event delegation on filesList
    elements.filesList.addEventListener('click', (e) => {
        const btn = e.target.closest('.file-remove');
        if (btn && btn.dataset.index !== undefined) {
            removeFile(parseInt(btn.dataset.index, 10));
        }
    });

    // Event delegation on packsActivation
    elements.packsActivation.addEventListener('click', (e) => {
        // Toggle Essentials Editor
        const toggleBtn = e.target.closest('.btn-toggle-edit');
        if (toggleBtn) {
            const editor = document.getElementById(toggleBtn.dataset.editorId);
            if (editor) {
                editor.style.display = editor.style.display === 'none' ? 'block' : 'none';
            }
            return;
        }

        // Download Individual .mcpack
        const downloadPackBtn = e.target.closest('.btn-download-pack');
        if (downloadPackBtn && downloadPackBtn.dataset.packId) {
            downloadSinglePack(downloadPackBtn.dataset.packId);
            return;
        }

        // Save Essentials
        const saveBtn = e.target.closest('.btn-save-essentials');
        if (saveBtn) {
            const { packId } = saveBtn.dataset;
            const uuid = document.getElementById(`uuid_${packId}`)?.value?.trim();
            const version = document.getElementById(`version_${packId}`)?.value?.trim();
            if (saveEditEssentials(packId, uuid, version)) {
                renderActivationOptions();
            }
            return;
        }

        // Dedupe Action
        const dedupeBtn = e.target.closest('#btnDedupeAction');
        if (dedupeBtn) {
            dedupeActivation();
            renderActivationOptions();
            return;
        }

        // Dupe Choice Radios
        const radio = e.target.closest('.dupe-radio');
        if (radio) {
            chooseDuplicate(radio.dataset.groupKey, radio.value);
            renderActivationOptions();
            return;
        }
    });

    elements.packsActivation.addEventListener('change', (e) => {
        // Checkbox activation
        const check = e.target.closest('.pack-activation-check');
        if (check) {
            togglePackActivation(check.dataset.packId, check.checked);
            // Atualiza a escolha mostrada nos grupos de mods repetidos
            if (document.querySelector('.dupe-group')) {
                renderActivationOptions();
                document.getElementById(check.id)?.focus();
            }
            return;
        }

        // Select category
        const select = e.target.closest('.select-category');
        if (select) {
            categorizeUnknownPack(select.dataset.packId, select.value);
            showResults();
            return;
        }
    });
}
