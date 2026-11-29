/** Finish a voice inference only while its consent and source still exist. */
export async function commitVoiceInference<T>(options: {
  active(): boolean;
  save(): Promise<T>;
  remove(saved: T): Promise<void>;
  storageFailed(): boolean;
}): Promise<'saved' | 'off' | 'not-saved'> {
  if (!options.active()) return 'off';
  const saved = await options.save();
  if (!options.active()) {
    await options.remove(saved);
    return 'off';
  }
  return options.storageFailed() ? 'not-saved' : 'saved';
}
