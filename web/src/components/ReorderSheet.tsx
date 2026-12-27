import { useEffect, useState } from 'react';
import { supersetLabels } from '../format.ts';
import { t } from '../i18n.ts';
import { Sheet, toast } from './ui.tsx';

interface Item {
  id: number;
  name: string;
  superset: string | null;
}

/** Neighbours in the same superset form one block, so a superset always moves as a whole. */
function blocksOf(items: Item[]): Item[][] {
  const blocks: Item[][] = [];
  for (const item of items) {
    const last = blocks[blocks.length - 1];
    if (item.superset && last?.[0].superset === item.superset) last.push(item);
    else blocks.push([item]);
  }
  return blocks;
}

/** Change the order of the exercises of a training day. In a workout you choose whether the program follows. */
export function ReorderSheet({
  open,
  onClose,
  items,
  askProgram = false,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  items: Item[];
  askProgram?: boolean;
  onSave: (order: number[], program: boolean) => Promise<void>;
}) {
  const [blocks, setBlocks] = useState<Item[][]>([]);
  const [program, setProgram] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBlocks(blocksOf(items));
    setProgram(false);
    // Only when the sheet opens: a reload in the background must not undo moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const move = (i: number, dir: 1 | -1) => {
    const next = [...blocks];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    setBlocks(next);
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSave(blocks.flat().map((e) => e.id), program);
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const labels = supersetLabels(blocks.flat());
  let n = 0;
  return (
    <Sheet open={open} onClose={onClose} label={t('Change order', 'Volgorde wijzigen')}>
      <h2>{t('Change order', 'Volgorde wijzigen')}</h2>
      <div className="stack" style={{ marginTop: 12 }}>
        <div className="list">
          {blocks.map((block, i) => {
            const names = block.map((e) => e.name).join(' + ');
            return (
              <div className="list-row reorder-row" key={block[0].id}>
                <div className="grow">
                  {block.map((e) => {
                    const label = labels[n++];
                    return (
                      <div className="title" key={e.id}>
                        {label && <span className="ss">{label}</span>}
                        {e.name}
                      </div>
                    );
                  })}
                </div>
                <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t(`Move ${names} up`, `${names} omhoog`)}>
                  ↑
                </button>
                <button className="icon-btn" disabled={i === blocks.length - 1} onClick={() => move(i, 1)} aria-label={t(`Move ${names} down`, `${names} omlaag`)}>
                  ↓
                </button>
              </div>
            );
          })}
        </div>
        {askProgram && (
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={program} onChange={(e) => setProgram(e.target.checked)} />
            {t('Also keep this order in the program', 'Deze volgorde ook in het programma houden')}
          </label>
        )}
        <button className="btn primary block" disabled={busy} onClick={save}>
          {t('Save order', 'Volgorde opslaan')}
        </button>
      </div>
    </Sheet>
  );
}
