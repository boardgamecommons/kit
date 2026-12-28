// Shared accessible Tablist and TabPanel primitives (WCAG 2.2 SC 2.1.1, SC 4.1.2).
// Implements roving tabIndex, ArrowLeft/ArrowRight/Home/End keyboard navigation, and
// programmatic aria-controls / role="tabpanel" / aria-labelledby bindings.
import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

export interface TabItem<T extends string = string> {
  id: T;
  tabId: string;
  panelId: string;
  label: ReactNode;
  ariaLabel?: string;
  testId?: string;
  className?: string;
}

export interface TablistProps<T extends string = string> {
  items: readonly TabItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel: string;
  className?: string;
  tabClassName?: string;
  activeTabClassName?: string;
}

export function Tablist<T extends string = string>({
  items,
  activeId,
  onSelect,
  ariaLabel,
  className,
  tabClassName = '',
  activeTabClassName = 'active',
}: TablistProps<T>) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const focusTab = (index: number) => {
    const target = items[index];
    if (!target) return;
    onSelect(target.id);
    tabRefs.current[index]?.focus();
  };

  const onKeyDown = (index: number, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || items.length === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      focusTab((index + 1) % items.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      focusTab((index - 1 + items.length) % items.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      focusTab(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      focusTab(items.length - 1);
    }
  };

  return (
    <div className={className} role="tablist" aria-label={ariaLabel}>
      {items.map((item, index) => {
        const selected = item.id === activeId;
        const classes = [tabClassName, item.className, selected ? activeTabClassName : ''].filter(Boolean).join(' ');
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={item.tabId}
            data-testid={item.testId}
            className={classes || undefined}
            aria-selected={selected}
            aria-controls={item.panelId}
            aria-label={item.ariaLabel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(item.id)}
            onKeyDown={(e) => onKeyDown(index, e)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps {
  id: string;
  labelledBy: string;
  active: boolean;
  className?: string;
  testId?: string;
  tabIndex?: number;
  children: ReactNode;
}

export function TabPanel({ id, labelledBy, active, className, testId, tabIndex, children }: TabPanelProps) {
  // A closed panel stays as an empty hidden element, so its tab's aria-controls always names something real.
  if (!active) return <div id={id} role="tabpanel" aria-labelledby={labelledBy} hidden />;
  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      className={className}
      data-testid={testId}
      tabIndex={tabIndex}
    >
      {children}
    </div>
  );
}
