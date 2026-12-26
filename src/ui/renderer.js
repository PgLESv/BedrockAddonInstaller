import { state } from '../core/state.js';
import { elements } from './elements.js';
import { escapeHtml } from '../utils/security.js';
import { isValidVersion, toVersionArray } from '../parsers/manifestValidator.js';
import { getDuplicateGroups, getExternalEntries } from '../services/packService.js';
import { formatFileSize, truncateName, getFileKind } from '../utils/formatters.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pixelIcon = name => `<svg class="px" aria-hidden="true"><use href="#px-${name}"/></svg>`;

export function updateActionsVisibility() {
    elements.actions.style.display = state.uploadedFiles.length > 0 ? 'flex' : 'none';
}

export function updateProgress(percentage, text) {
    elements.progressFill.style.width = percentage + '%';
    elements.progressText.textContent = text;
}

export function calculateTotalSize() {
    let total = 0;
    for (const pack of state.packs) {
        for (const blob of Object.values(pack.files)) {
            total += blob.size || 0;
        }
    }
    return total;
}

// A grade da bancada mostra os 9 primeiros arquivos; a lista completa fica logo abaixo
function renderCraftGrid() {
    elements.craftGrid.innerHTML = Array.from({ length: 9 }, (_, i) => {
        const file = state.uploadedFiles[i];
        return `<span class="slot">${file ? pixelIcon(getFileKind(file.name)) : ''}</span>`;
    }).join('');
}

export function renderFilesList() {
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
    }).join('');
}

export function showResults() {
    elements.progressSection.style.display = 'none';
    elements.resultsSection.style.display = 'block';

    const total = state.packs.length;
    const isWorld = Boolean(state.worldData);

    elements.resultsTitle.textContent = total === 0
        ? 'Nenhum addon encontrado'
        : isWorld ? 'Mapa carregado' : 'Addons organizados';
    elements.worldInfo.style.display = isWorld ? 'block' : 'none';
    elements.worldManagement.style.display = isWorld ? 'block' : 'none';
    elements.worldName.textContent = state.worldData?.name || '';
    elements.activationTitle.textContent = isWorld ? 'Escolha o que fica ligado neste mapa' : 'Escolha o que fica ligado';

    const countType = type => state.packs.filter(p => p.type === type).length;
    const unknown = countType('unknown');
    elements.resultsStats.textContent = total === 0
        ? 'Os arquivos enviados não têm nenhum mod que a ferramenta consiga ler.'
        : `${plural(total, 'pack', 'packs')} (${formatFileSize(calculateTotalSize())}): `
            + `${countType('behavior')} de comportamento e ${countType('resource')} de texturas`
            + (unknown > 0 ? `, ${unknown} para classificar.` : '.');

    renderActivationOptions();
}

function packVersion(pack) {
    const version = pack.manifest.header?.version;
    return isValidVersion(version) ? toVersionArray(version).join('.') : '';
}

const needsFix = pack => !pack.manifest.header?.uuid || !isValidVersion(pack.manifest.header.version);

function renderAlerts(duplicates) {
    const alerts = [];
    if (state.skipped.length > 0) {
        alerts.push(`
            <div class="alert warning" role="alert">
                <strong>Confira antes de baixar (${state.skipped.length})</strong>
                <ul>${state.skipped.map(s => `<li>${escapeHtml(s.name)}: ${escapeHtml(s.reason)}</li>`).join('')}</ul>
                <p>Mods que não puderam ser lidos não entram no download. Guarde uma cópia deles antes de apagar as pastas antigas.</p>
            </div>`);
    }

    const external = getExternalEntries('behavior').length + getExternalEntries('resource').length;
    if (external > 0) {
        alerts.push(`
            <div class="alert">
                <strong>${plural(external, 'mod ligado neste mapa não veio', 'mods ligados neste mapa não vieram')} no arquivo</strong>
                <p>Eles continuam na lista de ativação, porque podem estar instalados fora da pasta do mundo.</p>
            </div>`);
    }

    const corrupted = state.packs.filter(p => p.hasCorruptedManifest || needsFix(p)).length;
    if (corrupted > 0) {
        alerts.push(`
            <div class="alert warning">
                <strong>${plural(corrupted, 'mod veio', 'mods vieram')} com erro no manifest</strong>
                <p>Quando dá para recriar o arquivo, a correção já vai no pacote. Se o botão "Corrigir UUID/Versão" aparecer em um mod, preencha os dados que faltam.</p>
            </div>`);
    }

    if (duplicates.length > 0) {
        alerts.push(`
            <div class="alert warning">
                <strong>Há mods repetidos</strong>
                <p>Dois mods iguais ligados ao mesmo tempo podem travar o jogo. Escolha qual fica em cada grupo, ou deixe a ferramenta ligar só o primeiro.</p>
                <button class="btn btn-small" id="btnDedupeAction">Ligar só um por grupo</button>
                ${state.dedupe ? `<span class="dupe-status">${plural(state.dedupe.changed, 'cópia desligada', 'cópias desligadas')}</span>` : ''}
                ${duplicates.map(renderDuplicateGroup).join('')}
            </div>`);
    }
    return alerts.join('');
}

function describeCopy(pack, index) {
    const version = packVersion(pack);
    return [`cópia ${index + 1}`, version && `versão ${version}`, pack.fromWorld && 'já no mapa'].filter(Boolean).join(', ');
}

function renderDuplicateGroup([key, packs], groupIndex) {
    const activeCount = packs.filter(p => p.active).length;
    const selected = activeCount > 1 ? 'all' : activeCount === 0 ? 'none' : String(packs.findIndex(p => p.active));
    const option = (value, label) => `
        <label class="dupe-option">
            <input type="radio" name="dupe_grp_${groupIndex}" value="${value}" ${value === selected ? 'checked' : ''} data-group-key="${escapeHtml(key)}" class="dupe-radio">
            <span>${label}</span>
        </label>`;
    return `
        <fieldset class="dupe-group">
            <legend>${escapeHtml(packs[0].name)}, ${packs.length} cópias</legend>
            ${packs.map((p, i) => option(String(i), `${escapeHtml(p.name)} (${describeCopy(p, i)})`)).join('')}
            ${option('none', 'Nenhuma')}
            ${option('all', 'Todas, mesmo com risco de erro')}
        </fieldset>`;
}

function renderValidation({ errors, warnings }) {
    if (errors.length + warnings.length === 0) return '';
    const parts = [];
    if (errors.length > 0) parts.push(plural(errors.length, 'erro', 'erros'));
    if (warnings.length > 0) parts.push(plural(warnings.length, 'aviso', 'avisos'));
    return `
        <details class="validation ${errors.length > 0 ? 'has-errors' : ''}">
            <summary>${parts.join(' e ')} no manifest</summary>
            <ul>${[...errors, ...warnings].map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>
        </details>`;
}

function renderPack(pack) {
    const id = pack._id;
    const header = pack.manifest.header;
    const version = packVersion(pack);
    const details = [
        pack.fromWorld ? 'Já estava no mapa' : 'Novo',
        version && `versão ${version}`,
        pack.hasCorruptedManifest && 'manifest recriado'
    ].filter(Boolean).join(', ');

    return `
        <div class="pack-item">
            <div class="pack-main-row">
                <label class="pack-checkbox" for="${id}">
                    <input type="checkbox" id="${id}" data-pack-id="${id}" class="pack-activation-check" ${pack.active ? 'checked' : ''}>
                    <span class="pack-name">${escapeHtml(pack.name)}</span>
                    <span class="pack-details">${details}</span>
                    <span class="pack-uuid">${escapeHtml(header?.uuid || 'Sem UUID')}</span>
                </label>
                <div class="pack-actions">
                    ${needsFix(pack) ? `<button type="button" class="btn btn-small btn-toggle-edit" data-editor-id="editor_${id}">Corrigir UUID/Versão</button>` : ''}
                    <button type="button" class="btn btn-small btn-download-pack" data-pack-id="${id}" aria-label="Baixar ${escapeHtml(pack.name)} em .mcpack">Baixar .mcpack</button>
                </div>
            </div>
            ${pack.type === 'unknown' ? `
            <div class="category-selector">
                <label for="category_${id}">O que este mod faz?</label>
                <select id="category_${id}" data-pack-id="${id}" class="select-category">
                    <option value="">Escolha o tipo</option>
                    <option value="behavior">Muda o comportamento: itens, criaturas, funções</option>
                    <option value="resource">Muda o visual: texturas, modelos, sons</option>
                </select>
            </div>` : ''}
            ${renderValidation(pack.validation)}
            <div class="essentials-editor" id="editor_${id}" style="display:none">
                <label for="uuid_${id}">UUID</label>
                <input type="text" id="uuid_${id}" value="${escapeHtml(header?.uuid || '')}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
                <label for="version_${id}">Versão</label>
                <input type="text" id="version_${id}" value="${version}" placeholder="1.0.0">
                <button type="button" class="btn btn-small btn-save-essentials" data-pack-id="${id}">Salvar correção</button>
            </div>
        </div>`;
}

function renderPackGroup(type, title) {
    const packs = state.packs.filter(p => p.type === type);
    if (packs.length === 0) return '';
    return `
        <section class="pack-group is-${type}">
            <h4>${title}</h4>
            ${packs.map(renderPack).join('')}
        </section>`;
}

export function renderActivationOptions() {
    elements.packsActivation.innerHTML = renderAlerts(getDuplicateGroups())
        + renderPackGroup('unknown', 'Para classificar')
        + renderPackGroup('behavior', 'Behavior Packs: o que os mods fazem')
        + renderPackGroup('resource', 'Resource Packs: texturas e sons');
}
