import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export type Bucket = 'chat-files' | 'task-files';
const cache = new Map<string, { url: string; at: number }>();

/** 비공개 파일을 잠깐 볼 수 있는 주소 (1시간) */
export function useFileUrl(path: string | null, bucket: Bucket = 'chat-files') {
  const key = bucket + ':' + path;
  const [url, setUrl] = useState<string | null>(() => (path ? cache.get(key)?.url ?? null : null));
  useEffect(() => {
    if (!path) return;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 50 * 60 * 1000) return setUrl(hit.url);
    let live = true;
    supabase.storage
      .from(bucket)
      .createSignedUrl(path, 3600)
      .then(({ data }) => {
        if (!live || !data) return;
        cache.set(key, { url: data.signedUrl, at: Date.now() });
        setUrl(data.signedUrl);
      });
    return () => {
      live = false;
    };
  }, [path, bucket, key]);
  return url;
}

/**
 * 내려받을 때는 원래 이름(한글 포함)으로 저장되게 한다.
 * 서버가 주는 파일 이름은 %EC%82… 처럼 깨져 보여서, 파일을 받아 브라우저에서 이름을 붙여 저장한다.
 */
export async function downloadFile(path: string, name: string, bucket: Bucket = 'chat-files') {
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error || !data) throw error ?? new Error('download failed');
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const MAX_FILE = 50 * 1024 * 1024;

/** 저장소 경로에는 한글·특수문자를 못 쓰므로 영문·숫자만 남기고, 원래 이름은 DB 에 따로 둔다 */
function storageKey(folder: string, name: string) {
  const ext = (name.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? '').toLowerCase();
  const base = name
    .slice(0, name.length - ext.length)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(-60);
  return `${folder}/${crypto.randomUUID()}/${base || 'file'}${ext}`;
}

async function upload(bucket: Bucket, folder: string, file: File) {
  if (file.size > MAX_FILE) throw new Error('50MB 이하 파일만 올릴 수 있어요.');
  const path = storageKey(folder, file.name);
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type || undefined });
  if (error) throw error;
  return { file_path: path, file_name: file.name.slice(-200), file_type: file.type || 'application/octet-stream', file_size: file.size };
}

export const uploadToRoom = (roomId: string, file: File) => upload('chat-files', roomId, file);
export const uploadToTask = (taskId: string, file: File) => upload('task-files', taskId, file);
