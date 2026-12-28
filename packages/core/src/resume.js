export function buildResumeState(task) {
    const completed = task?.status === 'completed' || task?.status === 'done' || task?.verificationStatus === 'passed';
    return {
        taskId: task?.id ?? task?.taskId,
        goal: task?.goal ?? task?.request ?? task?.title,
        plan: task?.plan,
        completedSteps: Array.isArray(task?.completedSteps) ? task.completedSteps : [],
        filesChanged: Array.isArray(task?.filesChanged) ? task.filesChanged : [],
        pendingApprovals: Array.isArray(task?.pendingApprovals) ? task.pendingApprovals : [],
        verificationStatus: task?.verificationStatus,
        lastError: task?.lastError,
        snapshotId: task?.snapshotId ?? task?.snapshotPath,
        resumable: !completed && (task?.status !== 'missing'),
        completed,
    };
}
export function canResume(task) {
    if (!task)
        return false;
    const state = buildResumeState(task);
    return state.resumable;
}
function resolveStore(target, options) {
    if (options?.tasks)
        return options.tasks;
    if (options?.taskStore)
        return options.taskStore;
    if (target?.tasks)
        return target.tasks;
    if (target?.taskStore)
        return target.taskStore;
    if (typeof target?.get === 'function')
        return target;
    return null;
}
function resolveRuntime(target, options) {
    if (options?.runtime)
        return options.runtime;
    if (options?.departmentRuntime)
        return options.departmentRuntime;
    if (options?.department)
        return options.department;
    if (target?.resume && typeof target.resume === 'function')
        return target;
    if (target?.execute && typeof target.execute === 'function')
        return target;
    return null;
}
function pickRunner(options) {
    if (!options || typeof options !== 'object')
        return undefined;
    return options.runStep ?? options.run ?? options.executeStep ?? options.stepRunner ?? options.executor ?? options.worker ?? options.execute;
}
export function resumeTask(target, taskId, optionsOrRunner) {
    let options = {};
    let runner;
    if (typeof optionsOrRunner === 'function') {
        runner = optionsOrRunner;
    }
    else if (optionsOrRunner && typeof optionsOrRunner === 'object') {
        options = optionsOrRunner;
        runner = pickRunner(options);
    }
    const tasks = resolveStore(target, options);
    const runtime = resolveRuntime(target, options);
    const dryRun = !!(options?.dryRun || options?.['dry-run'] || options?.dry || options?.status);
    if (!tasks || typeof tasks.get !== 'function') {
        // If a runtime was passed directly, delegate to it.
        if (runtime && typeof runtime.resume === 'function') {
            return Promise.resolve(runtime.resume(taskId));
        }
        if (runtime && typeof runtime.execute === 'function') {
            return Promise.resolve(runtime.execute(taskId));
        }
        return { taskId, resumable: false, completed: false, lastError: 'task store not available' };
    }
    const task = tasks.get(taskId);
    if (!task) {
        const state = { taskId, resumable: false, completed: false, lastError: 'task not found' };
        if (runtime && typeof runtime.resume === 'function') {
            return Promise.resolve(runtime.resume(taskId)).catch(() => state);
        }
        return state;
    }
    const state = buildResumeState(task);
    if (state.completed)
        return state;
    const pendingApprovals = Array.isArray(task.pendingApprovals) ? task.pendingApprovals : [];
    if (task.state === 'blocked' && pendingApprovals.length > 0) {
        return { ...state, status: 'awaiting_approval', pendingApprovals };
    }
    if (dryRun)
        return state;
    // Step runner path.
    if (runner) {
        const run = async () => {
            const plan = task.plan ?? state.plan;
            const steps = Array.isArray(plan?.steps) ? plan.steps : [];
            const completed = new Set(Array.isArray(task.completedSteps) ? task.completedSteps : (state.completedSteps ?? []));
            const pendingSteps = steps.filter((s) => !completed.has(s.id) && s.status !== 'done');
            const executed = [];
            for (const step of pendingSteps) {
                await runner(step, task, state);
                completed.add(step.id);
                try {
                    step.status = 'done';
                }
                catch { /* ignore */ }
                executed.push(step.id);
            }
            const allDone = steps.length === 0 || steps.every((s) => completed.has(s.id) || s.status === 'done');
            const newState = {
                ...buildResumeState({ ...task, completedSteps: [...completed], plan, verificationStatus: task.verificationStatus }),
                completedSteps: [...completed],
                plan,
                resumable: !allDone,
                completed: allDone,
                status: allDone ? 'completed' : 'partial',
                executedSteps: executed,
            };
            try {
                if (typeof tasks.setResumeState === 'function')
                    tasks.setResumeState(taskId, newState);
            }
            catch { /* ignore */ }
            try {
                if (plan && typeof tasks.setPlan === 'function')
                    tasks.setPlan(taskId, plan);
            }
            catch { /* ignore */ }
            return newState;
        };
        return run();
    }
    // Runtime path.
    if (runtime) {
        if (typeof runtime.resume === 'function') {
            return Promise.resolve(runtime.resume(taskId)).then((res) => ({ ...state, ...(res ?? {}) }));
        }
        if (typeof runtime.execute === 'function') {
            return Promise.resolve(runtime.execute(taskId)).then((res) => ({ ...state, ...(res ?? {}) }));
        }
    }
    return state;
}
//# sourceMappingURL=resume.js.map