import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';

// Живые элементы без DOM: серверный рендер выполняет хуки, обработчики берём из дерева.
export function elements(make: () => ReactNode): ReactElement<ComponentProps<'button'>>[] {
  const found: ReactElement<ComponentProps<'button'>>[] = [];
  const visit = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object' || !('props' in node)) return;
    found.push(node as typeof found[number]);
    visit((node as typeof found[number]).props.children);
  };
  function Probe() {
    const tree = make();
    visit(tree);
    return tree;
  }
  html(<Probe />);
  return found;
}
