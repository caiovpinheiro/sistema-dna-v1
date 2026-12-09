-- Texto do horário escrito à mão no modelo de vaga (Grupos > Vaga > modelo). Vazio: o texto sai montado pelos dias.
DO $$
BEGIN
  IF to_regclass('public.vaga_repetida') IS NOT NULL THEN
    ALTER TABLE public.vaga_repetida ADD COLUMN IF NOT EXISTS texto_horario text;
  END IF;
END $$;
