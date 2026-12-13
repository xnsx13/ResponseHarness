import { useEffect, useState } from "react";
import { subscribeToast } from "../lib/toast";

interface ToastItem {
  id: number;
  message: string;
}

let nextId = 1;

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(
    () =>
      subscribeToast((message) => {
        const id = nextId++;
        setItems((current) => [...current, { id, message }]);
        setTimeout(() => {
          setItems((current) => current.filter((item) => item.id !== id));
        }, 2_600);
      }),
    []
  );

  return (
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className="toast">
          {item.message}
        </div>
      ))}
    </div>
  );
}
