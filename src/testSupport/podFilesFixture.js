export const root = 'https://pod.example/alice/';
export const aclFor = url => 'https://pod.example/policies/' + encodeURIComponent(new URL(url).pathname);

export function blobText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

export function podFixture() {
  const files = new Map(), requests = [];
  let revision = 0;
  const etag = () => '"' + ++revision + '"';
  const parentOf = url => new URL(url.endsWith('/') ? '..' : '.', url).href;
  const touchParent = url => {
    const p = files.get(parentOf(url));
    if (p) p.tag = etag();
  };
  function put(url, body = '', type = 'text/plain') {
    files.set(url, { body: body instanceof Blob ? body : new Blob([body]), type, tag: etag() });
    touchParent(url);
  }
  const members = url => [...files.keys()].filter(u => u !== url && parentOf(u) === url);
  const api = { files, requests, put, before: null, aclLink: aclFor };
  api.fetcher = async (url, init = {}) => {
    const method = init.method || 'GET', headers = new Headers(init.headers);
    requests.push({ method, url, headers });
    const override = await api.before?.({ method, url, headers, body: init.body });
    const old = files.get(url);
    const statusResponse = status => ({ok:status >= 200 && status < 300, status, url, headers:new Headers()});
    if (override) return statusResponse(override);
    if (headers.get('If-None-Match') === '*' && old) return statusResponse(412);
    if (headers.has('If-Match') && old?.tag !== headers.get('If-Match')) return statusResponse(412);
    if (method === 'PUT') {
      put(url, init.body || '', headers.get('Content-Type'));
      return statusResponse(old ? 204 : 201);
    }
    if (!old) return statusResponse(404);
    if (method === 'DELETE') {
      if (url.endsWith('/') && members(url).length) return statusResponse(409);
      files.delete(url); files.delete(aclFor(url)); touchParent(url);
      return statusResponse(204);
    }
    const blob = url.endsWith('/') ? new Blob(members(url).map(child =>
      '<> <http://www.w3.org/ns/ldp#contains> <' + child + '>.\n')) : old.body;
    return { ...statusResponse(200), headers: new Headers({
      'Content-Type': old.type, ETag:old.tag, Link:'<' + api.aclLink(url) + '>; rel="acl"',
    }), blob:async () => blob, text:() => blobText(blob) };
  };
  api.text = url => blobText(files.get(url).body);
  put(root, '', 'text/turtle');
  return api;
}
