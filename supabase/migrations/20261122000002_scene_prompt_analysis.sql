ALTER TABLE public.scene_prompt_packs
  ADD COLUMN IF NOT EXISTS analysis jsonb;
