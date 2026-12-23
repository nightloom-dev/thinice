// Картинка кошелька для окна «Card for X». Числа — из /api/wallet, от браузера только адрес и «спрятать адрес» (INV-18).
import { load } from '../../../../components/load';
import { cardPicture, walletDrawing } from '../../../../components/snapshot/image';
import type { WalletReport } from '../../../../src/contracts';

export const maxDuration = 60; // внутри — /api/wallet (ADR-0003)

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const query = new URLSearchParams({ address: (await params).address });
  const { data, error } = await load<WalletReport>(new URL(`/api/wallet?${query}`, request.url).href);
  if (error) return new Response(error.message, { status: 502 });
  if (!data!.positions.length) return new Response('Nothing to sell', { status: 404 });
  // Отчёт меняется, а адрес может быть спрятан: общим кэшам не отдаём.
  return cardPicture(walletDrawing(data!, new URL(request.url).searchParams.has('hide')), { 'cache-control': 'private, no-store' });
}
