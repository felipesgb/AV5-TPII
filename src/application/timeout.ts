export async function comPrazo<T>(
  operacao: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) throw new Error('Prazo precisa ser positivo e finito.');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const limite = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const erro = new Error('Tempo limite da operação excedido.');
      controller.abort(erro);
      reject(erro);
    }, ms);
  });
  // race observa também rejeições que chegam depois do timeout.
  try {
    return await Promise.race([Promise.resolve().then(() => operacao(controller.signal)), limite]);
  } finally {
    clearTimeout(timer!);
  }
}
