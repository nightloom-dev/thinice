// Названия ошибок. Отдельно от экрана: их берёт и components/ink/mistake.tsx, а экран берёт его (INV-8).
import type { Diagnosis } from '../../src/contracts';

export const DIAGNOSES: Record<Diagnosis['kind'], string> = {
  thin_ice: 'Thin ice',
  fomo: 'FOMO',
  tilt: 'Tilt',
  overpaid_pool: 'Overpaid pool',
};
