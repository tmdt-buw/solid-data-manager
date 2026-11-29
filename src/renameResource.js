import { DataFactory } from 'n3';
import { links, parseRdf, rdfSignature, writeRdf } from './folderRenameRdf';
import { namedFile, podRequest, versionOf, checkVersion, createOnly, verifyCopy } from './podFiles';

const aclNS = 'http://www.w3.org/ns/auth/acl#';
const resourcePredicates = new Set(['accessTo', 'default', 'defaultForNew'].map(p => aclNS + p));
const permissionsError = 'The permissions could not be preserved. The original file was kept.';

function aclLocation(response, resource) {
  const locations = links(response.headers.get('Link'), 'acl', resource);
  if (locations.length !== 1) throw Error(permissionsError);
  return locations[0];
}

async function fileAcl(fetcher, url) {
  const response = await fetcher(url, { cache: 'no-store', redirect: 'error', headers: { Accept: 'text/turtle' } });
  if (response.status === 404) return null;
  if (!response.ok || (response.url && response.url !== url)) throw Error(permissionsError);
  const text = await response.text();
  return { text, quads: parseRdf(text, url), etag: versionOf(response) };
}

function retargetRules(quads, source, target, oldAcl, newAcl) {
  return quads.map(({ subject, predicate, object, graph }) => {
    const localRule = subject.termType === 'NamedNode' && (subject.value === oldAcl || subject.value.startsWith(oldAcl + '#'));
    const resource = resourcePredicates.has(predicate.value) && object.termType === 'NamedNode' && object.value === source;
    return DataFactory.quad(localRule ? DataFactory.namedNode(newAcl + subject.value.slice(oldAcl.length)) : subject,
      predicate, resource ? DataFactory.namedNode(target) : object, graph);
  });
}

async function checkAcl(fetcher, url, expected) {
  if (expected) return checkVersion(fetcher, url, expected.etag, 'text/turtle');
  if (await fileAcl(fetcher, url)) throw Error(permissionsError);
}

export async function renameResource({ url, parentUrl, name, fetcher, reload }) {
  const source = new URL(url), parent = new URL(parentUrl);
  const target = namedFile(parent, name);
  if (new URL('.', source).href !== parent.href || source.pathname.endsWith('/')) throw Error('Invalid rename source.');
  if (decodeURIComponent(target) === decodeURIComponent(source.href)) return false;

  const original = await podRequest(fetcher, source.href, { headers: { Accept: '*/*' } }, 'Rename failed.');
  const sourceTag = versionOf(original), oldAcl = aclLocation(original, source.href);
  const policy = await fileAcl(fetcher, oldAcl);
  const exists = await fetcher(target, { method: 'HEAD', redirect: 'error', cache: 'no-store' });
  if (exists.status !== 404) throw Error('The target already exists or cannot be checked.');
  const data = await original.blob();
  // Only an innocuous placeholder is visible while the destination inherits the parent policy.
  const placeholder = new Blob([crypto.randomUUID()], { type: 'application/octet-stream' });
  await createOnly(fetcher, target, placeholder, placeholder.type);
  const markerTag = await verifyCopy(fetcher, target, placeholder);
  let newAcl, destinationPolicy, writingData = false, cleanable = false;
  try {
    const info = await podRequest(fetcher, target, { method: 'HEAD', headers: { Accept: '*/*' } });
    if (versionOf(info) !== markerTag) throw Error(permissionsError);
    newAcl = aclLocation(info, target);
    if (newAcl === oldAcl || await fileAcl(fetcher, newAcl)) throw Error(permissionsError);
    cleanable = true;
    if (policy) {
      const expected = retargetRules(policy.quads, source.href, target, oldAcl, newAcl);
      // An ambiguous ACL write may belong to another writer. Leave it for inspection.
      cleanable = false;
      const serialized = await writeRdf(expected);
      await createOnly(fetcher, newAcl, serialized, 'text/turtle');
      destinationPolicy = await fileAcl(fetcher, newAcl);
      if (!destinationPolicy || (destinationPolicy.text !== serialized &&
          rdfSignature(destinationPolicy.quads) !== rdfSignature(expected))) {
        throw Error(permissionsError);
      }
      cleanable = true;
    }
    await checkAcl(fetcher, oldAcl, policy);
    await checkAcl(fetcher, newAcl, destinationPolicy);
    await checkVersion(fetcher, source.href, sourceTag);
    writingData = true;
    await podRequest(fetcher, target, { method: 'PUT', body: data, headers: {
      'Content-Type': original.headers.get('Content-Type') || 'application/octet-stream', 'If-Match': markerTag,
    } }, 'Rename failed.');
    const copiedTag = await verifyCopy(fetcher, target, data);
    await checkAcl(fetcher, oldAcl, policy);
    await checkAcl(fetcher, newAcl, destinationPolicy);
    await checkVersion(fetcher, target, copiedTag);
    await podRequest(fetcher, source.href, { method: 'DELETE', headers: { 'If-Match': sourceTag, Accept: '*/*' } }, 'Rename failed.');
  } catch (error) {
    error.checkDestination = true;
    if (cleanable && !writingData) {
      try {
        await checkAcl(fetcher, newAcl, destinationPolicy);
        await podRequest(fetcher, target, { method: 'DELETE', headers: { 'If-Match': markerTag } });
        error.checkDestination = false;
      } catch { /* Preserve a destination that may have changed. */ }
    }
    throw error;
  }
  await reload(parent.href);
  return true;
}
