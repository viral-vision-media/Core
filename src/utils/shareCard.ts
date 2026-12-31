/**
 * v3 share progress card — draws today's score as a 1080×1350 PNG on a canvas.
 * Weekday names are Bangla by design (the rest of the UI is English).
 */
export interface ShareCardInput {
  name: string;
  dateLabel: string;
  weekdayBangla: string;
  score: number;
  rank: string;
  habitStreak: number;
  waterMl: number;
  waterGoalMl: number;
  workoutMinutes: number;
  focusMinutes: number;
  habitsDone: number;
  habitsTotal: number;
  cleanDays: number;
}

const W = 1080;
const H = 1350;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderShareCard(input: ShareCardInput): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0B1F1C');
  bg.addColorStop(0.6, '#0F2E2A');
  bg.addColorStop(1, '#071412');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Glow
  const glow = ctx.createRadialGradient(W / 2, 470, 40, W / 2, 470, 460);
  glow.addColorStop(0, 'rgba(45, 212, 191, 0.28)');
  glow.addColorStop(1, 'rgba(45, 212, 191, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#F5F7F6';
  ctx.font = '600 44px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CORE', W / 2, 120);
  ctx.fillStyle = 'rgba(245, 247, 246, 0.62)';
  ctx.font = '400 34px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(`${input.weekdayBangla} · ${input.dateLabel}`, W / 2, 170);

  // Score ring
  const cx = W / 2;
  const cy = 470;
  const r = 250;
  ctx.lineWidth = 34;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  const ratio = Math.min(1, Math.max(0, input.score / 100));
  ctx.strokeStyle = '#2DD4BF';
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
  ctx.stroke();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 190px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(String(Math.round(input.score)), cx, cy + 65);
  ctx.fillStyle = 'rgba(245, 247, 246, 0.7)';
  ctx.font = '500 36px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(input.rank, cx, cy + 125);

  // Stats grid
  const stats: Array<[string, string]> = [
    [`${input.habitsDone}/${input.habitsTotal}`, 'Habits'],
    [`${Math.round((input.waterMl / Math.max(1, input.waterGoalMl)) * 100)}%`, 'Water'],
    [`${input.workoutMinutes}m`, 'Trained'],
    [`${input.focusMinutes}m`, 'Focus'],
    [`${input.habitStreak}d`, 'Best streak'],
    [`${input.cleanDays}d`, 'Clean'],
  ];
  const cellW = 440;
  const cellH = 170;
  const gap = 24;
  const left = (W - (cellW * 2 + gap)) / 2;
  let i = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const [value, label] = stats[i++];
      const x = left + col * (cellW + gap);
      const y = 820 + row * (cellH + gap);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      roundRect(ctx, x, y, cellW, cellH, 28);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 60px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(value, x + 36, y + 92);
      ctx.fillStyle = 'rgba(245, 247, 246, 0.6)';
      ctx.font = '500 30px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(label, x + 36, y + 134);
    }
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#F5F7F6';
  ctx.font = '600 40px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(input.name ? `${input.name} — Day ${input.habitStreak}` : 'Core — 24/7 AI Discipline Coach', W / 2, 1310);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function shareOrSaveCard(blob: Blob): Promise<'shared' | 'downloaded' | 'failed'> {
  const file = new File([blob], 'core-progress.png', { type: 'image/png' });
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const shareApi = nav && (nav as Navigator & { canShare?: (d: { files: File[] }) => boolean; share?: (d: { files: File[]; title: string }) => Promise<void> }).share
    ? (nav as Navigator & { canShare?: (d: { files: File[] }) => boolean; share?: (d: { files: File[]; title: string }) => Promise<void> })
    : null;
  if (shareApi && shareApi.canShare?.({ files: [file] })) {
    try {
      await shareApi.share?.({ files: [file], title: 'Core progress' });
      return 'shared';
    } catch {
      // User cancelled the sheet — fall through to a download.
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'core-progress.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
