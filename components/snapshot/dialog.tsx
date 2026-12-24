'use client';
// Окно «Card for X» и кнопки, которые его открывают (DESIGN.md). Картинку и текст рисует и пишет сервер: здесь чисел нет (INV-18).
import Image from 'next/image';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '../ink/forms.tsx';
import { load, type Remote } from '../load';

/** PNG и текст поста с одного адреса. `src` нет — не получилось. */
type Shot = { key: string } & ({ blob: Blob; src: string; text: string } | { src?: undefined });

/** `picture` — адрес PNG, `page` — ссылка в посте; её нет, если адрес кошелька спрятан. */
function CardDialog({ picture, page, onClose, children }: { picture: string; page?: string; onClose: () => void; children?: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const [shot, setShot] = useState<Shot>();
  const [tries, setTries] = useState(0);
  const [said, say] = useState('');
  useEffect(() => { if (!box.current!.open) box.current!.showModal(); }, []);

  const key = `${picture} ${tries}`;
  useEffect(() => {
    const stop = new AbortController();
    let src: string | undefined;
    const read = async () => {
      const response = await fetch(picture, { signal: stop.signal });
      const text = new URLSearchParams(response.headers.get('x-card-text') ?? '').get('text');
      if (!response.ok || text === null) throw new Error(`Card picture: ${response.status}`);
      const blob = await response.blob();
      if (stop.signal.aborted) return;
      src = URL.createObjectURL(blob);
      setShot({ key, blob, src, text });
    };
    read().catch(() => { if (!stop.signal.aborted) setShot({ key }); });
    return () => {
      stop.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [picture, key]);

  // Поставили «Hide the address» — прежнюю картинку с адресом уже не отдаём.
  const now = shot?.key === key ? shot : undefined;
  const ready = now?.src === undefined ? undefined : now;
  const copy = async (write: () => Promise<void>, done: string) => {
    try {
      await write();
      say(done);
    } catch {
      say('Not allowed here');
    }
  };
  const post = new URLSearchParams({ text: ready?.text ?? '', ...(page && { url: `${window.location.origin}${page}` }) });
  return (
    <dialog ref={box} className="card" aria-label="Card for X" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="card-in">
        <header>
          <h2 className="print-field">Card for X</h2>
          <Button variant="text" onClick={() => box.current!.close()}>Close</Button>
        </header>
        <div className="card-picture">
          {ready ? <Image src={ready.src} alt={ready.text} width={1200} height={675} unoptimized />
            : <p role="status">{now ? 'The picture did not load.' : 'Drawing the picture…'}</p>}
          {now && !ready && <Button onClick={() => setTries(tries + 1)}>Try again</Button>}
        </div>
        <p className="card-text">{ready?.text}</p>
        {children}
        {/* Прячем, а не убираем: место под кнопки занято сразу. */}
        <div style={ready ? undefined : { visibility: 'hidden' }}>
          {/* Ссылка X картинку не прикрепляет: сначала её копируют, поэтому «Copy picture» — первая и главная. */}
          <p className="fine">Copy the picture first, then paste it into the post.</p>
          <div className="btns">
            <Button variant="primary" onClick={() => void copy(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': (ready as { blob: Blob }).blob })]), 'Picture copied')}>Copy picture</Button>
            <Button href={`https://x.com/intent/post?${post}`} target="_blank" rel="noreferrer">Post on X</Button>
            <Button onClick={() => void copy(() => navigator.clipboard.writeText(ready!.text), 'Text copied')}>Copy text</Button>
            <Button href={ready?.src ?? ''} prefetch={false} download="thinice.png" onClick={() => say('Saved')}>Save PNG</Button>
          </div>
        </div>
        <p className="fine" role="status">{said || '\u00a0'}</p>
      </div>
    </dialog>
  );
}

/** Карточка монеты: сервер считает и сохраняет её заново, окно открывается с готовой. `children` — соседние кнопки, `disabled` — суммы ещё нет. */
export function TokenCard({ coinType, amountUsd, label, disabled, children }: { coinType: string; amountUsd: number; label: string; disabled?: boolean; children?: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const [card, setCard] = useState<Remote<{ id: string }>>();   // пусто — в пути
  const making = !!card && !card.data && !card.error;
  async function make() {
    setCard({});
    setCard(await load('/api/verdict', { coinType, amountUsd }));
  }
  // Пока карточка считалась, кнопка была выключена и фокус потеряла: возвращаем сами.
  const close = () => {
    setCard(undefined);
    button.current?.focus();
  };
  const page = card?.data && `/v/${card.data.id}`;
  return (
    <>
      <div className="btns">{children}<Button ref={button} disabled={disabled || making} onClick={() => void make()}>{label}</Button></div>
      <p className="fine" role="status">{making ? 'Making the card…' : card?.error ? `No card. ${card.error.message}` : '\u00a0'}</p>
      {page && <CardDialog picture={`${page}/opengraph-image`} page={page} onClose={close} />}
    </>
  );
}

/** Карточка кошелька: адреса на картинке, в тексте и в ссылке нет, если его спрятали. */
export function WalletCard({ address }: { address: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const owner = encodeURIComponent(address);
  const page = `/w/${owner}`;
  const close = () => {
    setOpen(false);
    button.current?.focus();   // Safari кнопку по клику не фокусирует, и вернуть фокус окну некуда
  };
  return (
    <div className="btns after">
      <Button ref={button} onClick={() => setOpen(true)}>Share</Button>
      {open && (
        <CardDialog picture={`/api/wallet/card?address=${owner}${hidden ? '&hide=1' : ''}`} page={hidden ? undefined : page} onClose={close}>
          <label className="hide"><input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} /> Hide the address</label>
        </CardDialog>
      )}
    </div>
  );
}
