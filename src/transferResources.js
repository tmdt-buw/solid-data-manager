import { children, LDP } from './folderRenameRdf';
import { resourceUri } from './navigationTarget';
import { checkVersion, createOnly, podRequest, verifyCopy, versionOf } from './podFiles';

function folder(value) {
  const url = new URL(resourceUri(value));
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

function sameLocation(a, b) {
  return a.origin === b.origin && decodeURIComponent(a.pathname) === decodeURIComponent(b.pathname);
}

async function listing(fetcher, url) {
  const response = await podRequest(fetcher, url, { headers: { Accept: 'text/turtle' } });
  return { response, members: children(await response.text(), url) };
}

async function createDestination(fetcher, url, body, type, headers) {
  try {
    return await createOnly(fetcher, url, body, type, headers);
  } catch (error) {
    if (error.status === 412) throw Error('An item with this name already exists at the destination.');
    throw error;
  }
}

export async function transferResources({ urls, sourceFolder, targetFolder, copy, fetcher }) {
  const parent = folder(sourceFolder), target = folder(targetFolder);
  const roots = [...new Set(urls)].map(value => {
    const source = new URL(resourceUri(value));
    const directory = source.pathname.endsWith('/');
    if (!sameLocation(new URL(directory ? '..' : '.', source), parent) || sameLocation(source, parent)) {
      throw Error('Invalid source location.');
    }
    // Keep the encoded path segment, including literal question marks and hashes.
    const name = source.pathname.replace(/\/$/, '').split('/').pop();
    const dest = new URL(name + (directory ? '/' : ''), target);
    if (sameLocation(source, dest)) return null;
    if (directory && source.origin === target.origin &&
        decodeURIComponent(target.pathname).startsWith(decodeURIComponent(source.pathname))) {
      throw Error('A folder cannot be copied or moved into itself.');
    }
    return { source: source.href, dest: dest.href };
  }).filter(Boolean);

  const entries = [];
  let created = false;
  async function transfer(source, dest) {
    if (source.endsWith('/')) {
      const { members } = await listing(fetcher, source);
      await createDestination(fetcher, dest, null, 'text/turtle', { Link: '<' + LDP + 'BasicContainer>; rel="type"' });
      created = true;
      entries.push({ source, dest, members });
      for (const member of members) await transfer(member, dest + member.slice(source.length));
      return;
    }
    const response = await podRequest(fetcher, source, { headers: { Accept: '*/*' } });
    const sourceTag = copy ? null : versionOf(response);
    const data = await response.blob();
    await createDestination(fetcher, dest, data, response.headers.get('Content-Type') || 'application/octet-stream');
    created = true;
    if (!copy) entries.push({ source, dest, sourceTag, destTag: await verifyCopy(fetcher, dest, data) });
  }

  try {
    for (const { source, dest } of roots) await transfer(source, dest);
    if (!copy) await removeCopiedOriginals(fetcher, entries);
  } catch (error) {
    error.checkDestination = created;
    throw error;
  }
}

async function removeCopiedOriginals(fetcher, entries) {
  // Validate the complete selection before deleting the first original.
  for (const entry of entries) {
    if (entry.members) {
      const { members } = await listing(fetcher, entry.source);
      if (JSON.stringify(members) !== JSON.stringify(entry.members)) throw Error('Folder contents changed.');
    } else {
      await checkVersion(fetcher, entry.source, entry.sourceTag);
      await checkVersion(fetcher, entry.dest, entry.destTag);
    }
  }
  for (const { source, dest, sourceTag, destTag, members } of entries.reverse()) {
    let tag = sourceTag;
    if (members) {
      // A newly created member is never part of our deletion plan.
      const current = await listing(fetcher, source);
      if (current.members.length) throw Error('Folder contents changed.');
      await podRequest(fetcher, dest, { method: 'HEAD', headers: { Accept: 'text/turtle' } });
      tag = versionOf(current.response);
    } else {
      await checkVersion(fetcher, dest, destTag);
    }
    await podRequest(fetcher, source, {
      method: 'DELETE', headers: { 'If-Match': tag, Accept: members ? 'text/turtle' : '*/*' },
    }, 'The source changed or could not be removed.');
  }
}
