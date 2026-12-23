import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronDown } from 'lucide-react';

export type ChoiceOption = {
  value: number;
  /** The option's full name: shown on the closed control and read by screen readers. */
  label: string;
  /** Shorter text shown in the open list, when a group heading already says the rest. */
  listLabel?: string;
  group?: string;
};

type Common = {
  id: string;
  /** Accessible name of the control. */
  label: string;
  value: number;
  onChange: (value: number) => void;
  describedBy?: string;
};

/**
 * A yes/no setting as a switch. The current option's name stays visible beside it, so "Always On"
 * style labels still read the way CS2 words them.
 */
export function Switch({
  id,
  label,
  value,
  options,
  onChange,
  describedBy,
}: Common & { options: readonly ChoiceOption[] }) {
  const on = options.find((o) => o.value === 1)!;
  const off = options.find((o) => o.value === 0)!;
  const checked = value === 1;
  return (
    <button
      type="button"
      id={id}
      role="switch"
      className="switch"
      aria-label={label}
      aria-checked={checked}
      aria-describedby={describedBy}
      data-value={value}
      onClick={() => onChange(checked ? 0 : 1)}
    >
      <span className="switch-state">{checked ? on.label : off.label}</span>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
    </button>
  );
}

/** Two or three short choices side by side, one click each. */
export function Segmented({
  id,
  label,
  value,
  options,
  onChange,
  describedBy,
}: Common & { options: readonly ChoiceOption[] }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const move = (e: KeyboardEvent, from: number) => {
    const delta =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (from + delta + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      id={id}
      role="radiogroup"
      className="segmented"
      aria-label={label}
      aria-describedby={describedBy}
      data-value={value}
      style={{ '--segments': options.length, '--segment-index': index } as CSSProperties}
    >
      <span className="segmented-thumb" aria-hidden="true" />
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(node) => {
            refs.current[i] = node;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.listLabel ? o.label : undefined}
          tabIndex={i === index ? 0 : -1}
          data-value={o.value}
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
          onKeyDown={(e) => move(e, i)}
        >
          {o.listLabel ?? o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A select-only combobox (WAI-ARIA 1.2 pattern) with a styled list, replacing the browser's native
 * popup, which cannot be themed. Focus stays on the trigger; the list follows aria-activedescendant.
 */
export function Select({
  id,
  label,
  value,
  options,
  onChange,
  describedBy,
}: Common & { options: readonly ChoiceOption[] }) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const [active, setActive] = useState(selectedIndex);
  const selected = options[selectedIndex];
  const optionId = (i: number) => `${listId}-${i}`;

  const show = () => {
    setActive(selectedIndex);
    setOpen(true);
  };
  const choose = (i: number) => {
    const option = options[i];
    if (option && option.value !== value) onChange(option.value);
    setOpen(false);
  };

  // Open downward when the list fits, else upward when it fits there. When it fits on neither side,
  // use the roomier side and cap the list to it, so its own scrollbar reaches every option.
  useLayoutEffect(() => {
    if (!open || !root.current || !list.current) return;
    list.current.style.maxHeight = '';
    const trigger = root.current.getBoundingClientRect();
    const height = list.current.offsetHeight;
    const below = window.innerHeight - trigger.bottom - 8;
    const room = trigger.top - 8;
    const up = height > below && (height <= room || room > below);
    setAbove(up);
    if (height > (up ? room : below)) list.current.style.maxHeight = `${Math.max(0, up ? room : below)}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  /**
   * Jump to the next option whose name starts with what was typed in the last half second. Repeating
   * one letter ("ddd") cycles through the options that start with it, as native selects do.
   */
  const typeAhead = (key: string) => {
    const now = Date.now();
    const typedText = (now - typed.current.at > 500 ? '' : typed.current.text) + key.toLowerCase();
    typed.current = { text: typedText, at: now };
    const text = [...typedText].every((c) => c === typedText[0]) ? typedText[0]! : typedText;
    const start = open ? active : selectedIndex;
    for (let step = text.length === 1 ? 1 : 0; step <= options.length; step++) {
      const i = (start + step) % options.length;
      const o = options[i]!;
      if (o.label.toLowerCase().startsWith(text) || o.listLabel?.toLowerCase().startsWith(text)) return i;
    }
    return -1;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        show();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        choose(e.key === 'Home' ? 0 : last);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const i = typeAhead(e.key);
        if (i >= 0) choose(i);
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey) choose(active);
        else setActive((i) => Math.max(0, i - 1));
        break;
      case 'Home':
      case 'PageUp':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
      case 'PageDown':
        e.preventDefault();
        setActive(last);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Tab':
        choose(active);
        break;
      case 'Escape':
        // Close the list only, not a dialog the control sits in.
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const i = typeAhead(e.key);
          if (i >= 0) setActive(i);
        }
    }
  };

  return (
    <div
      className={`select${open ? ' is-open' : ''}${above ? ' opens-up' : ''}`}
      ref={root}
      data-value={value}
    >
      <button
        type="button"
        id={id}
        role="combobox"
        className="select-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(active) : undefined}
        aria-describedby={describedBy}
        data-value={value}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="select-value">{selected?.label}</span>
        <ChevronDown className="select-chevron" size={16} aria-hidden="true" />
      </button>
      <ul
        id={listId}
        ref={list}
        role="listbox"
        aria-label={`${label} options`}
        className="select-list"
        hidden={!open}
        tabIndex={-1}
      >
        {options.map((o, i) => {
          const heading = o.group && o.group !== options[i - 1]?.group ? o.group : null;
          return [
            heading && (
              <li key={`group-${heading}`} role="presentation" className="select-group">
                {heading}
              </li>
            ),
            <li
              key={o.value}
              id={optionId(i)}
              role="option"
              aria-selected={o.value === value}
              aria-label={o.listLabel ? o.label : undefined}
              className={`select-option${i === active ? ' is-active' : ''}`}
              data-index={i}
              data-value={o.value}
              onPointerMove={() => setActive(i)}
              // Keep focus on the trigger so the keyboard keeps working after a click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
            >
              <span>{o.listLabel ?? o.label}</span>
              {o.value === value && <Check size={15} aria-hidden="true" />}
            </li>,
          ];
        })}
      </ul>
    </div>
  );
}
