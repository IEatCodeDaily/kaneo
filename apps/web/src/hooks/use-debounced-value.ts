import { useEffect, useState } from "react";

export function useDebouncedValue<T>(value: T, delay = 150) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    if (typeof value === "string" && value.length === 0) {
      setDebouncedValue(value);
      return;
    }
    const timeout = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timeout);
  }, [value, delay]);

  return debouncedValue;
}
