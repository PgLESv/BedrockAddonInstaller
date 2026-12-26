// Testes de ponta a ponta: do envio dos arquivos até o conteúdo do zip exportado
import assert from 'node:assert';
import fs from 'node:fs';
import test, { beforeEach } from 'node:test';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import JSZip from 'jszip';

// O mínimo do navegador que o código usa
globalThis.JSZip = JSZip;
globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
        blob.arrayBuffer().then(result => this.onload({ target: { result } }), error => this.onerror({ target: { error } }));
    }
};
const nodes = {};
const node = id => nodes[id] ??= {
    style: {}, classList: { add() {}, remove() {} }, listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    click() { this.clicks = (this.clicks || 0) + 1; }
};
globalThis.document = { getElementById: node, querySelector: () => node('toast') };
console.error = console.warn = () => {};

const { state, clearState } = await import('../src/core/state.js');
const { addFiles, removeFile, processAddons, validateFile, setupEventListeners } = await import('../src/ui/events.js');
const { buildOrganizedZip, buildPackZip } = await import('../src/services/exportService.js');
const { processAddonFile, saveEditEssentials, categorizeUnknownPack, chooseDuplicate, setAllPacksActive, dedupeActivation } =
    await import('../src/services/packService.js');

const uuid = (n, group = '1111') => `${String(n).padStart(8, '0')}-${group}-4111-8111-111111111111`;
const manifest = (name, type, n, header = {}) => JSON.stringify({
    format_version: 2,
    header: { name, uuid: uuid(n), version: [1, 0, 0], min_engine_version: [1, 20, 0], ...header },
    modules: [{ type, uuid: uuid(n, '2222'), version: [1, 0, 0] }]
});
async function zipFile(name, files) {
    const zip = new JSZip();
    for (const [path, content] of Object.entries(files)) zip.file(path, content);
    return new File([await zip.generateAsync({ type: 'uint8array' })], name);
}
async function exported() {
    const data = await buildOrganizedZip().generateAsync({ type: 'uint8array' });
    const zip = await JSZip.loadAsync(data);
    const json = async path => JSON.parse(await zip.file(path).async('string'));
    return {
        json,
        files: Object.keys(zip.files).filter(p => !zip.files[p].dir),
        behavior: await json('world_behavior_packs.json'),
        resource: await json('world_resource_packs.json')
    };
}
const names = () => state.packs.map(p => p.name).sort();
const activeNames = () => state.packs.filter(p => p.active).map(p => p.name).sort();
const good = () => zipFile('good.mcpack', { 'manifest.json': manifest('Good', 'data', 10) });
const world = (files = {}) => zipFile('w.mcworld', { 'level.dat': 'x', 'behavior_packs/On/manifest.json': manifest('On', 'data', 3), ...files });

beforeEach(clearState);

test('mapa: mantém ligado/desligado, ordem, campos extras e mods de fora do arquivo', async () => {
    const outside = { pack_id: uuid(99), version: [2, 0, 0] };
    await addFiles([await zipFile('w.mcworld', {
        'Bedrock level/level.dat': 'x',
        'Bedrock level/behavior_packs/On/manifest.json': manifest('On', 'data', 3),
        'Bedrock level/behavior_packs/Off/manifest.json': manifest('Off', 'data', 4),
        'Bedrock level/behavior_packs/First/manifest.json': manifest('First', 'data', 5),
        'Bedrock level/world_behavior_packs.json': JSON.stringify([
            { pack_id: uuid(5), version: [1, 0, 0], subpack: 'hd' }, outside, { pack_id: uuid(3), version: [1, 0, 0] }
        ])
    }), await good()]);
    await processAddons();
    assert.deepStrictEqual(activeNames(), ['First', 'Good', 'On']);

    const out = await exported();
    assert.deepStrictEqual(out.behavior, [
        { pack_id: uuid(5), version: [1, 0, 0], subpack: 'hd' }, outside,
        { pack_id: uuid(3), version: [1, 0, 0] }, { pack_id: uuid(10), version: [1, 0, 0] }
    ]);
    assert.ok(out.files.includes('behavior_packs/Off/manifest.json'), 'pack desligado continua no zip, sem o prefixo do mapa');

    setAllPacksActive(false);
    assert.deepStrictEqual((await exported()).behavior, [outside]);
});

test('mapa: duas versões do mesmo pack, só a listada fica ligada', async () => {
    await addFiles([await world({
        'behavior_packs/New/manifest.json': manifest('New', 'data', 3, { version: [2, 0, 0] }),
        'world_behavior_packs.json': JSON.stringify([{ pack_id: uuid(3), version: [2, 0, 0] }])
    })]);
    await processAddons();
    assert.deepStrictEqual(activeNames(), ['New']);
    assert.deepStrictEqual((await exported()).behavior, [{ pack_id: uuid(3), version: [2, 0, 0] }]);
});

test('mapa sem lista de ativação ou com lista ilegível: tudo ligado', async () => {
    await addFiles([await world({ 'world_behavior_packs.json': '{ quebrado' })]);
    await processAddons();
    assert.deepStrictEqual(activeNames(), ['On']);
    assert.strictEqual(state.skipped[0].name, 'world_behavior_packs.json');
});

test('versão em texto entra na lista de ativação', async () => {
    await processAddonFile(await zipFile('v3.mcpack', { 'manifest.json': manifest('V3', 'data', 2, { version: '1.3.1' }) }));
    assert.deepStrictEqual(state.packs[0].validation.errors, []);
    assert.deepStrictEqual((await exported()).behavior, [{ pack_id: uuid(2), version: [1, 3, 1] }]);
});

test('manifest recriado ou editado vai para os dois downloads', async () => {
    await processAddonFile(await zipFile('broken.zip', { 'behavior_packs/Mod/Manifest.json': '{ "header": { quebrado', 'behavior_packs/Mod/a.txt': 'x' }));
    let out = await exported();
    let saved = await out.json('behavior_packs/Mod/manifest.json');
    assert.strictEqual(out.behavior[0].pack_id, saved.header.uuid);
    assert.strictEqual(saved.modules[0].type, 'data');
    assert.ok(!out.files.includes('behavior_packs/Mod/Manifest.json'), 'o manifest quebrado não pode sobrar no zip');

    assert.ok(saveEditEssentials(state.packs[0]._id, uuid(7), '3.2.1'));
    out = await exported();
    saved = await out.json('behavior_packs/Mod/manifest.json');
    assert.deepStrictEqual([saved.header.uuid, saved.header.version], [uuid(7), [3, 2, 1]]);
    assert.deepStrictEqual(out.behavior, [{ pack_id: uuid(7), version: [3, 2, 1] }]);
    const single = JSON.parse(await buildPackZip(state.packs[0]).file('manifest.json').async('string'));
    assert.deepStrictEqual(single, saved);
});

test('tipo de um manifest ilegível vem da pasta ou do usuário', async () => {
    await addFiles([await world({ 'resource_packs/Bad/manifest.json': '{ quebrado' })]);
    await processAddons();
    const bad = state.packs.find(p => p.name === 'Bad');
    assert.strictEqual(bad.type, 'resource');
    assert.strictEqual(bad.manifest.modules[0].type, 'resources');

    clearState();
    await processAddonFile(await zipFile('solto.mcpack', { 'manifest.json': '{ quebrado' }));
    assert.strictEqual(state.packs[0].type, 'unknown');
    categorizeUnknownPack(state.packs[0]._id, 'resource');
    assert.strictEqual(state.packs[0].validation.valid, true);
    assert.strictEqual((await exported()).resource.length, 1);
});

test('tudo que ficou de fora é listado', async () => {
    await addFiles([
        await zipFile('vazio.mcpack', { 'leia.txt': 'x' }), new File(['não é zip'], 'corrompido.mcpack'),
        await zipFile('varios.zip', { 'dentro.mcpack': 'lixo' }), await good()
    ]);
    await processAddons();
    assert.deepStrictEqual(names(), ['Good']);
    assert.deepStrictEqual(state.skipped.map(s => s.name), ['vazio.mcpack', 'corrompido.mcpack', 'dentro.mcpack']);
    assert.ok(node('packsActivation').innerHTML.includes('corrompido.mcpack'));

    clearState();
    await addFiles([await world({ 'behavior_packs/Upper/Manifest.json': manifest('Upper', 'data', 6), 'resource_packs/Sem/a.png': 'x' })]);
    await processAddons();
    assert.deepStrictEqual(names(), ['On', 'Upper']);
    assert.deepStrictEqual(state.skipped.map(s => s.name), ['resource_packs/Sem/']);
});

test('zip anexo dentro de um pack não gera aviso', async () => {
    await processAddonFile(await zipFile('a.mcpack', { 'manifest.json': manifest('A', 'data', 1), 'docs.zip': 'lixo' }));
    assert.deepStrictEqual([names(), state.skipped], [['A'], []]);
});

test('arquivos ocultos do Mac são ignorados', async () => {
    await processAddonFile(await zipFile('mac.zip', {
        'Pack/manifest.json': manifest('Mac', 'resources', 12),
        '__MACOSX/Pack/._manifest.json': '\0', '__MACOSX/._x.mcpack': '\0'
    }));
    assert.deepStrictEqual([names(), state.skipped], [['Mac'], []]);
});

test('lista de envio: mapa e mods convivem, e remover o mapa sai do modo mapa', async () => {
    await addFiles([await good(), await world(), await zipFile('g2.mcpack', { 'manifest.json': manifest('Good2', 'resources', 11) })]);
    assert.deepStrictEqual(state.uploadedFiles.map(f => f.name), ['w.mcworld', 'good.mcpack', 'g2.mcpack']);
    await processAddons();
    assert.deepStrictEqual(names(), ['Good', 'Good2', 'On']);

    removeFile(0);
    assert.strictEqual(state.worldMode, false);
    await processAddons();
    assert.deepStrictEqual(names(), ['Good', 'Good2']);
});

test('detecção de mapa: só pela estrutura real, inclusive em .tgz', async () => {
    await addFiles([await zipFile('mobs.zip', { 'MobsDB/manifest.json': manifest('MobsDB', 'data', 13) })]);
    assert.strictEqual(state.worldMode, false);
    await addFiles([await zipFile('mundo.zip', { 'Mapa/db/MANIFEST-000001': 'x' })]);
    assert.strictEqual(state.worldMode, true);
    clearState();
    await addFiles([new File([gzipSync(tar([{ name: 'level.dat', data: 'x' }]))], 'mundo.tgz')]);
    assert.strictEqual(state.worldMode, true);
});

function tar(entries) {
    const blocks = entries.flatMap(({ name, data, type = '0' }) => {
        const header = Buffer.alloc(512);
        header.write(name.slice(0, 100));
        header.write(Buffer.byteLength(data).toString(8).padStart(11, '0'), 124);
        header.write(type, 156);
        const body = Buffer.alloc(Math.ceil(Buffer.byteLength(data) / 512) * 512);
        body.write(data);
        return [header, body];
    });
    return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test('tar: nomes longos (GNU e PAX), arquivos vazios e caminhos com ".."', async () => {
    const dir = `behavior_packs/Mod/${'pasta_longa/'.repeat(10)}`;
    const pax = path => {
        const rest = ` path=${path}\n`;
        let size = Buffer.byteLength(rest);
        while (String(size).length + Buffer.byteLength(rest) !== size) size = String(size).length + Buffer.byteLength(rest);
        return size + rest;
    };
    const data = tar([
        { name: 'behavior_packs/Mod/manifest.json', data: manifest('Mod', 'data', 1) },
        { name: '././@LongLink', type: 'L', data: `${dir}a.png\0` }, { name: `${dir}a.png`, data: 'A' },
        { name: 'PaxHeader', type: 'x', data: pax(`${dir}ação.png`) }, { name: `${dir}ação.png`, data: 'B' },
        { name: 'behavior_packs/Mod/vazio.txt', data: '' }, { name: 'behavior_packs/Mod/../../fora.txt', data: 'x' }
    ]);
    await processAddonFile(new File([gzipSync(data)], 'backup.tar.gz'));
    const sub = dir.replace('behavior_packs/Mod/', '');
    assert.deepStrictEqual(Object.keys(state.packs[0].files).sort(), [`${sub}a.png`, `${sub}ação.png`, 'vazio.txt'].sort());
    assert.strictEqual(await state.packs[0].files[`${sub}a.png`].text(), 'A');

    await processAddonFile(new File([data.subarray(0, 700)], 'cortado.tar'));
    assert.strictEqual(state.skipped[0].name, 'cortado.tar');
});

test('nome "pack.name" é trocado pelo nome real', async () => {
    await processAddonFile(await zipFile('x.mcpack', { 'manifest.json': manifest('pack.name', 'data', 15), 'texts/en_US.lang': 'pack.name=Dragons\r\n' }));
    await processAddonFile(await zipFile('carros.mcpack', { 'manifest.json': manifest('pack.name', 'data', 16) }));
    assert.deepStrictEqual(names(), ['Dragons', 'carros']);
});

test('packs repetidos: a escolha mostrada segue o estado real', async () => {
    await addFiles([
        await zipFile('a.mcpack', { 'manifest.json': manifest('Dup', 'data', 14) }),
        await zipFile('b.mcpack', { 'manifest.json': manifest('dup', 'data', 14) })
    ]);
    await processAddons();
    setupEventListeners();
    const checkedRadio = () => node('packsActivation').innerHTML.match(/value="(\w+)" checked/)[1];
    assert.strictEqual(checkedRadio(), 'all');

    chooseDuplicate(uuid(14), '1');
    assert.deepStrictEqual(activeNames(), ['dup']);
    node('selectAllBtn').listeners.click();
    assert.strictEqual(checkedRadio(), 'all');
    dedupeActivation();
    const out = await exported();
    assert.strictEqual(out.behavior.length, 1);
    assert.ok(out.files.includes('behavior_packs/dup_2/manifest.json'), 'pastas que só diferem em maiúsculas não podem se misturar');
});

test('teclado: Enter nas dicas não abre o seletor de arquivos', () => {
    setupEventListeners();
    const { keydown } = node('dropZone').listeners;
    const press = target => keydown({ key: 'Enter', target, preventDefault() {} });
    press({});
    assert.strictEqual(node('fileInput').clicks, undefined);
    press(node('dropZone'));
    assert.strictEqual(node('fileInput').clicks, 1);
});

test('limite de tamanho: a mensagem mostra o limite real', () => {
    const size = 2 * 1024 ** 3;
    assert.strictEqual(validateFile({ name: 'a.zip', size }).valid, true);
    assert.match(validateFile({ name: 'a.zip', size: size + 1 }).errors[0], /2 GB/);
});

test('service worker: rede primeiro no site, cache primeiro no CDN, cache quando offline', async () => {
    const source = fs.readFileSync('sw.js', 'utf8');
    const cache = new Map([['https://site/script.js', 'antigo'], ['https://cdn/lib.js', 'lib'], ['./index.html', 'index']]);
    const listeners = {};
    let online = true;
    vm.runInNewContext(source, {
        URL,
        self: { location: { origin: 'https://site' }, addEventListener: (type, fn) => { listeners[type] = fn; } },
        caches: { match: async key => cache.get(key.url || key), open: async () => ({ put() {} }) },
        fetch: async () => { if (!online) throw new Error('offline'); return { status: 200, type: 'basic', clone() {}, body: 'novo' }; }
    });
    const get = async (url, mode = 'cors') => {
        let response;
        listeners.fetch({ request: { method: 'GET', url, mode }, respondWith: r => { response = r; } });
        return response;
    };
    assert.strictEqual((await get('https://site/script.js')).body, 'novo');
    assert.strictEqual(await get('https://cdn/lib.js'), 'lib');
    online = false;
    assert.strictEqual(await get('https://site/script.js'), 'antigo');
    assert.strictEqual(await get('https://site/outra', 'navigate'), 'index');
});

test('bibliotecas externas têm verificação de integridade e estão no cache offline', () => {
    const scripts = fs.readFileSync('index.html', 'utf8').match(/<script src="https:[^>]+>/g);
    assert.ok(scripts.length > 0);
    for (const tag of scripts) {
        assert.match(tag, /integrity="sha512-[^"]+" crossorigin="anonymous"/);
        assert.ok(fs.readFileSync('sw.js', 'utf8').includes(tag.match(/src="([^"]+)"/)[1]));
    }
});
