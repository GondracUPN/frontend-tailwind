import { useCallback, useRef, useState } from 'react';

/**
 * Evita enviar dos veces la misma acción y permite mostrar que está en curso.
 * `ejecutar(claves, accion)` ignora la llamada si alguna de sus claves sigue ocupada.
 * El ref bloquea al instante; el estado solo sirve para pintar.
 */
export default function useAccionEnCurso() {
  const activas = useRef(new Set());
  const [claves, setClaves] = useState(() => new Set());

  const ejecutar = useCallback(async (clave, accion) => {
    const propias = [].concat(clave).map(String);
    if (propias.some((item) => activas.current.has(item))) return undefined;
    propias.forEach((item) => activas.current.add(item));
    setClaves(new Set(activas.current));
    try {
      return await accion();
    } finally {
      propias.forEach((item) => activas.current.delete(item));
      setClaves(new Set(activas.current));
    }
  }, []);

  const ocupado = useCallback((clave) => claves.has(String(clave)), [claves]);
  return { ejecutar, ocupado };
}
