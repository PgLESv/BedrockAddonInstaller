export const CONFIG = {
    // Navegadores não conseguem ler arquivos maiores que ~2 GB para a memória
    MAX_FILE_SIZE: 2 * 1024 * 1024 * 1024,
    MAX_FILES: 200,
    COMPRESSION_LEVEL: 6,
    SUPPORTED_EXTENSIONS: ['.zip', '.mcpack', '.mcaddon', '.mcworld', '.tar', '.gz', '.tgz']
};
