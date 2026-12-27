export type FiuuVtReconnect = {
 paymentId: string;
 offlineAt: number;
 onlineAt?: number;
 statusRequested?: true;
};

export function noteFiuuVtOffline(
 previous: FiuuVtReconnect | null, paymentId: string, now: number,
): FiuuVtReconnect {
 if (previous?.paymentId === paymentId && previous.onlineAt === undefined) return previous;
 return { paymentId, offlineAt: now };
}

export function mayResumeFiuuVtStatus(
 reconnect: FiuuVtReconnect | null, paymentId: string, now: number,
): reconnect is FiuuVtReconnect & { onlineAt: number } {
 return reconnect?.paymentId === paymentId && reconnect.onlineAt !== undefined
  && reconnect.offlineAt <= reconnect.onlineAt && reconnect.onlineAt <= now
  && now - reconnect.onlineAt <= 60_000 && !reconnect.statusRequested;
}

export function fiuuVtNetworkTransport(connection: unknown): 'wifi' | 'cellular' | 'unknown' {
 if (!connection || typeof connection !== 'object' || !('type' in connection)) return 'unknown';
 return connection.type === 'wifi' || connection.type === 'cellular' ? connection.type : 'unknown';
}
