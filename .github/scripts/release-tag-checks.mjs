import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureReleaseTag, readReleaseVersion } from './release-tag.mjs';

const sha = 'a'.repeat(40);
const tagSha = 'b'.repeat(40);
const defaults = {
    version: '4.3.1',
    sha,
    repository: 'prezly/analytics',
    token: 'test',
};
function mock(responses) {
    const calls = [];
    return {
        calls,
        request: async (url, options) => {
            calls.push({
                path: url.split('/git/')[1],
                method: options.method,
                body: options.body && JSON.parse(options.body),
            });
            assert(responses.length, 'Unexpected API request');
            const [status, data] = responses.shift();
            return { status, ok: status >= 200 && status < 300, json: async () => data };
        },
    };
}
test('dry-run tag check never writes', async () => {
    const api = mock([[404]]);
    await ensureReleaseTag({ ...defaults, ...api, mode: 'check' });
    assert.deepEqual(api.calls, [{ path: 'ref/tags/v4.3.1', method: 'GET', body: undefined }]);
});
test('creates only the version tag as an annotated tag at the release commit', async () => {
    const api = mock([
        [404],
        [201, { sha: tagSha }],
        [201, {}],
        [200, { object: { type: 'tag', sha: tagSha } }],
    ]);
    await ensureReleaseTag({ ...defaults, ...api, mode: 'create' });
    assert.deepEqual(
        api.calls.filter((call) => call.method === 'POST'),
        [
            {
                path: 'tags',
                method: 'POST',
                body: { tag: 'v4.3.1', message: 'v4.3.1', object: sha, type: 'commit' },
            },
            { path: 'refs', method: 'POST', body: { ref: 'refs/tags/v4.3.1', sha: tagSha } },
        ],
    );
});
for (const type of ['commit', 'tag']) {
    test(`retry preserves an existing ${type} tag at the same commit`, async () => {
        const responses = [[200, { object: { type, sha: type === 'tag' ? tagSha : sha } }]];
        if (type === 'tag') responses.push([200, { object: { type: 'commit', sha } }]);
        const api = mock(responses);
        await ensureReleaseTag({ ...defaults, ...api, mode: 'create' });
        assert(api.calls.every((call) => call.method === 'GET'));
    });
}
test('rejects an existing tag at a different commit before any write', async () => {
    const api = mock([[200, { object: { type: 'commit', sha: 'c'.repeat(40) } }]]);
    await assert.rejects(
        ensureReleaseTag({ ...defaults, ...api, mode: 'check' }),
        /another commit/,
    );
    assert(api.calls.every((call) => call.method === 'GET'));
});
test('permission errors are not treated as missing tags', async () => {
    const api = mock([[403]]);
    await assert.rejects(ensureReleaseTag({ ...defaults, ...api, mode: 'create' }), /HTTP 403/);
    assert(api.calls.every((call) => call.method === 'GET'));
});
test('a concurrent tag creation fails without overwriting it', async () => {
    const api = mock([[404], [201, { sha: tagSha }], [422]]);
    await assert.rejects(ensureReleaseTag({ ...defaults, ...api, mode: 'create' }), /HTTP 422/);
    assert(!api.calls.some((call) => call.method === 'PATCH'));
});

function versions({ lerna = '4.3.1', manifest = '4.3.1', source = '4.3.1' } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'analytics-tag-'));
    const pkg = join(root, 'packages', 'analytics-nextjs');
    mkdirSync(join(pkg, 'src'), { recursive: true });
    writeFileSync(join(root, 'lerna.json'), JSON.stringify({ version: lerna }));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.1.0', private: true }));
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version: manifest }));
    writeFileSync(join(pkg, 'src', 'version.ts'), `export const version = '${source}';\n`);
    return root;
}
test('uses the version shared by lerna.json, package.json and src/version.ts', (t) => {
    const root = versions();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    assert.equal(readReleaseVersion(pathToFileURL(`${root}/`)), '4.3.1');
});
for (const [label, overrides, error] of [
    ['package.json', { manifest: '4.3.2' }, /package\.json must match/],
    ['src/version.ts', { source: '4.3.2' }, /src\/version\.ts must match/],
]) {
    test(`rejects a ${label} version that differs from lerna.json`, (t) => {
        const root = versions(overrides);
        t.after(() => rmSync(root, { recursive: true, force: true }));
        assert.throws(() => readReleaseVersion(pathToFileURL(`${root}/`)), error);
    });
}
