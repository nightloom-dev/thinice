// Концентрация LP и качество объёма в блоке «Pools»: SPEC §5.5, ADR-0010. Тексты проверок приходят из маршрута.
import type { Check } from '../../src/contracts';
import { CheckNotice } from '../ui';

export function LiquidityChecks({ lp, volume }: { lp?: Check; volume?: Check }) {
  const checks = [lp, volume].filter((check) => check !== undefined);
  if (checks.length === 0) return null;
  return (
    <ul className="list">
      {checks.map((check) => (
        <li key={check.id}>
          <strong>{check.title}</strong>
          <CheckNotice check={check} />
          <span className="stamp">Source: {check.source}</span>
        </li>
      ))}
    </ul>
  );
}
