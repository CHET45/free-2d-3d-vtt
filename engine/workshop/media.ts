import { heard, t } from '../../shared/i18n.ts';
import { LIMITS } from '../../shared/limits.ts';
import { PORTABLE_LIMITS, PORTABLE_MIME, portableAssetBytes, type PortableAsset } from '../../shared/portable.ts';
import { readPortableAssets, sizeText } from '../../shared/portable-assets.ts';
import { sniffKind } from '../../shared/sniff.ts';
import type { Issue } from '../../shared/issue.ts';
import { acquireModel } from '../table/figure/model.ts';
import type { VisualEnv } from '../table/figure/types.ts';
import { prepareImage } from '../table/ui/image.ts';
import { issuesText } from './document.ts';

function base64(bytes: Uint8Array): string {
  const segments: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x4000) segments.push(String.fromCharCode(...bytes.subarray(i, i + 0x4000)));
  return btoa(segments.join(''));
}

async function hashId(bytes: Uint8Array<ArrayBuffer>, ext: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('') + '.' + ext;
}

export async function uploadMedia(file: Blob, kind: 'model' | 'image', maxSide = 1024): Promise<PortableAsset> {
  if (kind === 'model' && file.size > PORTABLE_LIMITS.model) throw new Error(t`Модель больше ${heard(sizeText(PORTABLE_LIMITS.model))}`);
  const prepared = kind === 'image' ? (await prepareImage(file, maxSide)).blob : file;
  const bytes = new Uint8Array(await prepared.arrayBuffer());
  const ext = sniffKind(bytes);
  if (!ext || (ext === 'glb') !== (kind === 'model')) throw new Error(t('Неподходящий формат файла'));
  const id = await hashId(bytes, ext);
  const name = file instanceof File ? file.name.replace(/\.[^.]*$/, '').slice(0, LIMITS.assetName - 6) : 'media';
  const asset = { id, name: (name || 'media') + '.' + ext, mime: PORTABLE_MIME[ext], data: base64(bytes) };
  const issues: Issue[] = [];
  readPortableAssets([asset], issues);
  if (issues.length) throw new Error(issuesText(issues));
  return asset;
}

/** Decode the complete candidate before replacing the draft. The model loader enforces its post-decode render limits. */
export async function decodeMedia(asset: PortableAsset, env: VisualEnv) {
  const bytes = portableAssetBytes(asset);
  const ext = asset.id.split('.').at(-1)!;
  if (await hashId(bytes, ext) !== asset.id) throw new Error(t`Содержимое не совпадает с идентификатором ресурса ${asset.id}`);
  const blob = new Blob([bytes], { type: asset.mime });
  const url = URL.createObjectURL(blob);
  try {
    if (ext === 'glb') {
      const model = await acquireModel(asset.id, { ...env, assetUrl: () => url });
      model.release();
    } else {
      (await createImageBitmap(blob)).close();
    }
    return url;
  } catch (e) {
    URL.revokeObjectURL(url);
    const reason = typeof e === 'object' && e && 'message' in e ? String(e.message) : String(e);
    throw new Error(t`Не удалось открыть «${asset.name}». ${heard(reason)}`);
  }
}
