export interface RpcPermissionRequest {
  id: string;
  tool: string;
  path?: string | undefined;
  command?: string | undefined;
  reason: string;
  createdAt: number;
}

export interface RpcPermissionCore {
  setPermissionNotifier(notifier: ((request: RpcPermissionRequest) => void) | null): void;
  resolvePendingPermission(id: string, answer: 'allow' | 'deny'): boolean;
}

export function attachRpcPermissionBridge(
  core: RpcPermissionCore,
  emit: (event: Record<string, unknown>) => void,
): (message: unknown) => boolean {
  core.setPermissionNotifier((request) => {
    emit({
      type: 'permission_request',
      id: request.id,
      tool: request.tool,
      path: request.path,
      command: request.command,
      reason: request.reason,
      createdAt: request.createdAt,
    });
  });

  return (message: unknown): boolean => {
    if (!message || typeof message !== 'object') return false;
    const response = message as { type?: unknown; id?: unknown; answer?: unknown };
    if (response.type !== 'permission_response' || typeof response.id !== 'string') return false;
    if (response.answer !== 'allow' && response.answer !== 'deny') return false;
    return core.resolvePendingPermission(response.id, response.answer);
  };
}
