export function isArchiveFile(fileName) {
    return /\.(zip|mcpack|mcaddon|tar|gz|tgz)$/i.test(fileName || '');
}

export function isManifestFile(path) {
    return /(^|\/)manifest\.json$/i.test(path);
}

// Arquivos ocultos que o macOS coloca nos zips (ex: __MACOSX/Pack/._manifest.json)
export function isMacJunk(path) {
    return /(^|\/)(__MACOSX\/|\._)/.test(path);
}

// Registros PAX têm o formato "<tamanho> <chave>=<valor>\n", com o tamanho em bytes
function readPaxPath(bytes, decoder) {
    let path = null;
    let pos = 0;
    while (pos < bytes.length) {
        const space = bytes.indexOf(32, pos);
        const length = parseInt(decoder.decode(bytes.subarray(pos, space)), 10);
        if (space < 0 || !(length > 0)) break;
        const record = decoder.decode(bytes.subarray(space + 1, pos + length - 1));
        if (record.startsWith('path=')) path = record.slice(5);
        pos += length;
    }
    return path;
}

export function processTarFile(uint8Array) {
    const zip = new JSZip();
    const decoder = new TextDecoder('utf-8');
    const readText = (bytes) => decoder.decode(bytes).split('\0')[0].trim();
    let offset = 0;
    // Nome longo (GNU 'L' ou PAX 'x') que vale para a próxima entrada
    let longName = null;

    while (offset < uint8Array.length - 512) {
        const header = uint8Array.subarray(offset, offset + 512);
        offset += 512;
        if (header.every(byte => byte === 0)) {
            // Dois blocos vazios seguidos marcam o fim do TAR
            if (uint8Array.subarray(offset, offset + 512).every(byte => byte === 0)) break;
            continue;
        }

        const fileType = String.fromCharCode(header[156]);
        const fileSize = parseInt(readText(header.subarray(124, 136)), 8) || 0;
        if (offset + fileSize > uint8Array.length) {
            throw new Error('Arquivo TAR incompleto');
        }
        const content = uint8Array.subarray(offset, offset + fileSize);
        offset += Math.ceil(fileSize / 512) * 512;

        if (fileType === 'L') {
            longName = readText(content);
            continue;
        }
        if (fileType === 'x') {
            longName = readPaxPath(content, decoder) ?? longName;
            continue;
        }
        if (fileType === 'g') continue;

        const prefix = readText(header.subarray(345, 500));
        const shortName = readText(header.subarray(0, 100));
        const fileName = longName ?? (prefix ? `${prefix}/${shortName}` : shortName);
        longName = null;

        // Caminhos com ".." poderiam gravar fora da pasta ao extrair o zip gerado
        if (!fileName || fileName.split('/').includes('..')) continue;

        const isFile = fileType === '0' || fileType === '\0';
        if (isFile && !fileName.endsWith('/')) {
            zip.file(fileName, content);
        }
    }
    return zip;
}

async function gunzip(file) {
    const stream = file.stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decompressFile(file) {
    const fileName = file.name.toLowerCase();
    if (fileName.endsWith('.rar') || fileName.endsWith('.7z')) {
        throw new Error('arquivos .rar e .7z não são suportados, converta para .zip');
    }

    try {
        if (/\.(tar\.gz|tgz)$/.test(fileName)) return processTarFile(await gunzip(file));
        if (fileName.endsWith('.gz')) return await JSZip.loadAsync(await gunzip(file));
        if (fileName.endsWith('.tar')) return processTarFile(new Uint8Array(await file.arrayBuffer()));
        return await JSZip.loadAsync(file);
    } catch (error) {
        console.error(`Erro ao descompactar ${file.name}:`, error);
        const reason = /encrypted/i.test(error.message)
            ? 'arquivo protegido por senha'
            : 'arquivo corrompido ou em formato inválido';
        throw new Error(reason, { cause: error });
    }
}
