export * from './types.js';
export * from './catalog.js';
export * from './validation.js';
export * from './registry.js';
export * from './selection.js';
export * from './prompt.js';
export * from './orchestration.js';
export * from './evaluation.js';
export * from './performance.js';

export function createModelSelector(options: { registry: any }) {
  const registry = options.registry;
  return {
    select(taskOrInput: any) {
      const input = taskOrInput && taskOrInput.task ? taskOrInput : { task: taskOrInput };
      return registry.selectModel(input);
    },
    selectModel(input: any) {
      const normalized = input && input.task ? input : { task: input };
      return registry.selectModel(normalized);
    },
    fallback(...args: any[]) {
      if (args.length === 1 && args[0] && typeof args[0] === 'object') {
        const input = args[0];
        const failedModelId = input.failedModelId ?? input.modelId ?? input.id;
        const task = input.task ?? input;
        return registry.fallback(failedModelId, task);
      }
      return registry.fallback(args[0], args[1] ?? {});
    },
  };
}
export * from './provider-architecture.js';
export * from './engine.js';
