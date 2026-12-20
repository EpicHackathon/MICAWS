import type { PendingChange } from "../shared/savedMeeting.js";

// Store only encrypted pending commands. The decryption key is supplied after meeting authorization.
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export async function draftVault(keyText: string, storage = localStorage) {
  const key = await crypto.subtle.importKey(
    "raw",
    decode(keyText),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const prefix = (id: string) => `micaws-draft:${id}`;
  const slot = (id: string, commandKey: string) => `${prefix(id)}:${commandKey}`;
  // Older versions stored one encrypted command at the meeting key.
  const legacy = new Map<string, { key: string; raw: string }>();
  return {
    async save(id: string, draft: PendingChange) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) },
        key,
        new TextEncoder().encode(JSON.stringify(draft)),
      );
      storage.setItem(
        slot(id, draft.key),
        JSON.stringify({
          iv: encode(iv),
          data: encode(new Uint8Array(encrypted)),
        }),
      );
    },
    async read(id: string): Promise<PendingChange | null> {
      const old = storage.getItem(prefix(id));
      let saved = old;
      for (let i = 0; !saved && i < storage.length; i++) {
        const name = storage.key(i);
        if (name?.startsWith(prefix(id) + ":")) saved = storage.getItem(name);
      }
      if (!saved) return null;
      const { iv, data } = JSON.parse(saved);
      const pending: PendingChange = JSON.parse(
        new TextDecoder().decode(
          await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: decode(iv),
              additionalData: new TextEncoder().encode(id),
            },
            key,
            decode(data),
          ),
        ),
      );
      if (old) legacy.set(id, { key: pending.key, raw: old });
      return pending;
    },
    clear(id: string, commandKey: string) {
      storage.removeItem(slot(id, commandKey));
      const previous = legacy.get(id);
      if (previous?.key === commandKey && storage.getItem(prefix(id)) === previous.raw) {
        storage.removeItem(prefix(id));
        legacy.delete(id);
      }
    },
  };
}
