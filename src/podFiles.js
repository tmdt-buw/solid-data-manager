export function namedFile(parent, name) {
  const value = String(name || '').trim();
  if (!value || value === '.' || value === '..' || /[\\/]/.test(value) ||
      Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
    throw Error('Invalid file name.');
  }
  return new URL(encodeURIComponent(value), parent).href;
}

export async function podRequest(fetcher, url, init = {}, message = 'The resource could not be read.') {
  const response = await fetcher(url, { cache: 'no-store', ...init, redirect: 'error' });
  if (!response.ok || (response.url && response.url !== url)) {
    throw Object.assign(Error(message), { status: response.status });
  }
  return response;
}

export function versionOf(response) {
  const etag = response.headers.get('ETag');
  if (!etag || etag.startsWith('W/')) throw Error('The Pod did not provide a safe file version.');
  return etag;
}

export function createOnly(fetcher, url, body, type, headers = {}) {
  return podRequest(fetcher, url, {
    method: 'PUT', body,
    headers: { 'Content-Type': type, 'If-None-Match': '*', ...headers },
  }, 'The destination could not be created.');
}

export async function checkVersion(fetcher, url, tag, accept = '*/*') {
  const head = await podRequest(fetcher, url, { method: 'HEAD', headers: { Accept: accept } },
    'A file or its permissions changed. Refresh before continuing.');
  if (versionOf(head) !== tag) throw Error('A file or its permissions changed. Refresh before continuing.');
}

// Read back in bounded slices. Equal lengths alone cannot verify two different files.
function bufferOf(blob) {
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

export async function verifyCopy(fetcher, url, original) {
  const response = await podRequest(fetcher, url, { headers: { Accept: '*/*' } });
  const tag = versionOf(response);
  const saved = await response.blob();
  const mismatch = 'The copied file could not be verified.';
  if (saved.size !== original.size) throw Error(mismatch);
  for (let start = 0; start < original.size; start += 1024 * 1024) {
    const end = start + 1024 * 1024;
    const [left, right] = await Promise.all([original, saved].map(blob => bufferOf(blob.slice(start, end))));
    const other = new Uint8Array(right);
    if (new Uint8Array(left).some((byte, i) => byte !== other[i])) throw Error(mismatch);
  }
  return tag;
}
