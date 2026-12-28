import { useEffect, useRef, useState, type ReactNode } from "react";
import { Minus, Plus, X, ImagePlus, Phone } from "lucide-react";
import { motion } from "framer-motion";
import { message } from "./client";
import type { Config } from "./model";
export function Brand({ logo }: { logo?: string }) {
  return (
    <a className="brand" href="/">
      <img alt="" src={logo || "/mark.svg"} />
      <span>
        LIVE <em>PAROTTA</em>
      </span>
    </a>
  );
}
export function StallName({ hero = false }: { hero?: boolean }) {
  const Title = hero ? "h1" : "strong";
  return (
    <div className="stall-name">
      <Title aria-label={hero ? "Oru Parotta" : undefined}>
        {hero ? (
          <>
            <span className="hero-o-parotta" aria-hidden="true">
              <img src="/food/parotta.webp" alt="" />
            </span>
            ru{" "}
            <span className="hero-parotta-word">
              Par
              <span className="hero-o-eater" aria-hidden="true">
                <img src="/hero-eater.jpg" alt="" />
              </span>
              tta
            </span>
          </>
        ) : (
          <>
            Oru <span>Parotta</span>
          </>
        )}
      </Title>
      <span lang="te"># పరోటా అంటే ఇదే రా</span>
      {hero && (
        <span className="roman-tagline" lang="te-Latn">
          Parotta anta idhee ra
        </span>
      )}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  hidden = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  hidden?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const previous = document.body.style.overflow;
    if (hidden) {
      if (el.open) el.close();
      return;
    }
    if (!el.open) el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      if (el.open) el.close();
      document.body.style.overflow = previous;
    };
  }, [hidden]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      hidden={hidden}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="dialog-inner"
      >
        <div className="modal-title">
          <h2>{title}</h2>
          <button aria-label="Close" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </motion.div>
    </dialog>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Switch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      className="switch"
      onClick={() => onChange(!value)}
    >
      <i />
      {label}
    </button>
  );
}
export function Qty({
  count,
  change,
  max,
  name,
  showZero = false,
}: {
  count: number;
  change: (n: number) => void;
  max: number;
  name: string;
  showZero?: boolean;
}) {
  return count || showZero ? (
    <div className="qty">
      <button
        type="button"
        aria-label={"Remove one " + name}
        disabled={!count}
        onClick={() => change(count - 1)}
      >
        <Minus size={16} />
      </button>
      {count}
      <button
        type="button"
        aria-label={"Add one " + name}
        disabled={count >= max}
        onClick={() => change(count + 1)}
      >
        <Plus size={16} />
      </button>
    </div>
  ) : (
    <button
      type="button"
      className="add"
      aria-label={"Add " + name}
      disabled={!max}
      onClick={() => change(1)}
    >
      Add <Plus size={17} strokeWidth={2.5} />
    </button>
  );
}
export function Notice({ error }: { error?: string }) {
  return error ? (
    <p className="warning" role="alert">
      {error}
    </p>
  ) : null;
}
export function Upload({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
}) {
  const [error, fail] = useState("");
  async function pick(file?: File) {
    if (!file) return;
    try {
      if (file.size > 10000000) throw Error("Choose an image below 10 MB.");
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.close();
      let result = "";
      for (const quality of [0.88, 0.7, 0.5, 0.3]) {
        result = canvas.toDataURL("image/jpeg", quality);
        if (result.length < 310000) break;
      }
      if (result.length >= 310000) throw Error("Choose a smaller image.");
      set(result);
      fail("");
    } catch (e) {
      fail(message(e));
    }
  }
  return (
    <div className="stack">
      <div className="flex items-center gap-3">
        {value && <img className="thumb" src={value} alt={label} />}
        <label className="secondary cursor-pointer relative">
          <ImagePlus size={17} />
          {label}
          <input
            className="absolute inset-0 opacity-0 cursor-pointer"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </label>
        {value && (
          <button className="link" type="button" onClick={() => set("")}>
            Remove
          </button>
        )}
      </div>
      <Notice error={error} />
    </div>
  );
}
const contactNames: Record<string, string> = {
  "8500282097": "Durgesh",
  "6300192136": "Basha",
  "9515319643": "Charan",
};
export function ContactLinks({ contact }: { contact: string }) {
  return (
    <>
      {(contact || "8500282097, 6300192136, 9515319643")
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean)
        .map((phone) => {
          const digits = phone.replace(/[^+\d]/g, "");
          const name = contactNames[digits];
          const content = name ? (
            <span className="footer-contact-item">
              <small>{name}</small>
              <span>{phone}</span>
            </span>
          ) : (
            phone
          );
          return digits.length >= 7 ? (
            <a key={phone} href={"tel:" + digits}>
              {content}
            </a>
          ) : (
            <span key={phone}>{content}</span>
          );
        })}
    </>
  );
}
export function StallFooter({
  config,
  demo,
  className = "wrap",
  children,
}: {
  config?: Partial<Pick<Config, "logo" | "location" | "contact">>;
  demo?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <footer className={className}>
      <div className="footer-info">
        <Brand logo={config?.logo} />
        <div className="footer-meta">
          <div className="footer-title">
            <span className="stall-highlight">
              {config?.location || "Stall No. 16"}
            </span>
            <strong>
              Kerala Specials · Explore different types of Parotta
            </strong>
          </div>
          <div className="footer-contacts">
            <Phone size={15} />
            <ContactLinks contact={config?.contact || ""} />
          </div>
        </div>
      </div>
      <div className="footer-links">
        {children}
        {demo && <small>Local demo</small>}
      </div>
    </footer>
  );
}
