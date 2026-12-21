import { useEffect, useState } from 'react';
import { supabase } from './supabase';

const BUCKET = 'chat-files';
const cache = new Map<string, { url: string; at: number }>();

/** 비공개 파일을 잠깐 볼 수 있는 주소 (1시간) */
export function useFileUrl(path: string | null) {
  const [url, setUrl] = useState<string | null>(() => (path ? cache.get(path)?.url ?? null : null));
  useEffect(() => {
    if (!path) return;
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < 50 * 60 * 1000) return setUrl(hit.url);
    let live = true;
    supabase.storage
      .from(BUCKET)
      .createSignedUrl(path, 3600)
      .then(({ data }) => {
        if (!live || !data) return;
        cache.set(path, { url: data.signedUrl, at: Date.now() });
        setUrl(data.signedUrl);
      });
    return () => {
      live = false;
    };
  }, [path]);
  return url;
}

export async function downloadFile(path: string, name: string) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300, { download: name });
  if (error || !data) throw error ?? new Error('download failed');
  window.open(data.signedUrl, '_blank', 'noopener');
}

export const MAX_FILE = 50 * 1024 * 1024;

export async function uploadToRoom(roomId: string, file: File) {
  if (file.size > MAX_FILE) throw new Error('50MB 이하 파일만 올릴 수 있어요.');
  const safe = file.name.replace(/[^\w.\-가-힣]/g, '_').slice(-80) || 'file';
  const path = `${roomId}/${crypto.randomUUID()}/${safe}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
  if (error) throw error;
  return { file_path: path, file_name: file.name, file_type: file.type || 'application/octet-stream', file_size: file.size };
}
