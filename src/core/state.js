let __packIdSeq = 0;

export function generatePackId() {
    return `pack_${Date.now()}_${__packIdSeq++}`;
}

export const state = {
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

export function resetProcessedAddons() {
    state.packs = [];
    state.skipped = [];
    state.worldData = null;
    state.dedupe = null;
}

export function clearState() {
    state.uploadedFiles = [];
    state.worldMode = false;
    resetProcessedAddons();
}
