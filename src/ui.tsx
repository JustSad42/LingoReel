// Shared controls: Radix (the layer under shadcn/ui) for pop-ups and dropdowns, Motion for the sliding highlight.
import { Children, isValidElement, useEffect, useRef, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import { Select } from "radix-ui";
import { motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import Icon from "./Icon";

/** The highlight that slides to whatever is selected; pills sharing an id are one highlight. */
export const Pill = ({ id, className }: { id: string; className: string }) => (
  <motion.span aria-hidden className={className} layoutId={id} transition={{ type: "spring", stiffness: 500, damping: 40 }} />
);

type OptionProps = { value?: string | number; disabled?: boolean; children?: ReactNode };
const EMPTY = "__empty__"; // Radix does not allow "" as an item value
const stop = (e: SyntheticEvent) => e.stopPropagation();

/** A themed <select>: same <option> children and onChange(e.target.value). */
export function Pick({ value, onChange, children, className = "", title, disabled }: {
  value: string | number; onChange: (e: { target: { value: string } }) => void; children: ReactNode; className?: string; title?: string; disabled?: boolean;
}) {
  const options = (Children.toArray(children) as ReactElement<OptionProps>[]).filter(isValidElement);
  return (
    <Select.Root value={String(value) || EMPTY} onValueChange={(v) => onChange({ target: { value: v === EMPTY ? "" : v } })} disabled={disabled}>
      <Select.Trigger className={("pick " + className).trim()} title={title}>
        <span className="pick-value"><Select.Value /></span>
        <Select.Icon asChild><Icon name="down" size={14} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        {/* events from the portal still bubble to React parents (the player pauses on click, changes volume on wheel) */}
        <Select.Content className="pick-menu" position="popper" sideOffset={6} onClick={stop} onDoubleClick={stop} onWheel={stop}>
          <Select.Viewport>
            {options.map((o) => {
              const v = String(o.props.value ?? o.props.children) || EMPTY;
              return (
                <Select.Item key={v} value={v} disabled={o.props.disabled} className="pick-item">
                  <Select.ItemText>{o.props.children}</Select.ItemText>
                </Select.Item>
              );
            })}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

/** A number that counts up to its value (after Magic UI's number ticker). */
export function Count({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  const target = useMotionValue(0);
  const spring = useSpring(target, { stiffness: 220, damping: 40 });
  useEffect(() => target.set(value), [value, target]);
  useEffect(() => spring.on("change", (n) => { if (ref.current) ref.current.textContent = String(Math.round(n)); }), [spring]);
  return still ? <span>{value}</span> : <span key="moving" ref={ref}>0</span>;
}
