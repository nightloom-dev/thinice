'use client';
import { Pen } from '../ink/marks';
import { raised } from './fall';

/** The price line falls from .tip-dollar, the last stroke of "$". With a bound there is no fall. */
export function Bye({ what, lost, atMost }: { what: string; lost: string; atMost?: boolean }) {
  return (
    <span className="bye" aria-hidden="true">
      <span>Buy</span>
      <span>{what}</span>
      <Pen served>bye</Pen>
      <Pen served={atMost ? true : 'upright'}>{atMost ? <><small>over </small><b>{raised(lost)}</b></> : raised(lost)}<i className="tip-dollar" /></Pen>
    </span>
  );
}
