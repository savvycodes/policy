type MaybePromise<T> = T | Promise<T>;

export class AuthorizationError extends Error {
    constructor(message = "Not authorized") {
        super(message);
        this.name = "AuthorizationError";
    }
}

export interface CreatePolicyOptions<Context>
    extends Partial<PolicyHooks<Context>> { }

export interface PolicyHooks<Context> {
    readonly before?: (
        context: Context,
        resource: unknown,
    ) => MaybePromise<boolean | null>;
}

export type PolicyHandler<Context, Resource> = (
    context: Context,
    resource: Resource,
) => MaybePromise<boolean>;

type PolicyExecutor<Context, Resource> = {
    bivarianceHack(context: Context, resource: Resource): Promise<boolean>;
}["bivarianceHack"];

interface PolicyDefinitionMembers<Context, Resource>
    extends PolicyHooks<Context> {
    readonly kind: "policy";
    bind(resource: Resource): BoundPolicy<Context, Resource>;
    with(resource: Resource): BoundPolicy<Context, Resource>;
}

export type PolicyDefinition<Context, Resource> =
    PolicyExecutor<Context, Resource> & PolicyDefinitionMembers<Context, Resource>;

export interface BoundPolicy<Context, Resource = unknown> {
    readonly kind: "bound";
    readonly policy: PolicyDefinition<Context, Resource>;
    readonly resource: Resource;
    evaluate(context: Context): Promise<boolean>;
}

export interface CompositePolicy<Context> {
    readonly kind: "composite";
    readonly operator: "and" | "or";
    readonly policies: readonly Enforceable<Context>[];
}

export type Enforceable<Context> =
    | PolicyDefinition<Context, unknown>
    | BoundPolicy<Context, unknown>
    | CompositePolicy<Context>;

export interface EnforceOptions {
    readonly error?: Error | (() => Error);
    readonly message?: string;
}

export function createPolicy<Context>(options?: CreatePolicyOptions<Context>) {
    const { before } = options ?? {};

    return function definePolicy<Resource>(
        handler: PolicyHandler<Context, Resource>,
    ): PolicyDefinition<Context, Resource> {
        const beforeHook = before as
            | ((context: Context, resource: Resource) => MaybePromise<boolean | null>)
            | undefined;

        const executor = async (
            context: Context,
            resource: Resource,
        ): Promise<boolean> => {
            if (beforeHook) {
                const result = await beforeHook(context, resource);
                if (result === true) return true;
                if (result === false) return false;
            }

            const resolved = await handler(context, resource);
            return Boolean(resolved);
        };

        const policy = executor as PolicyDefinition<Context, Resource>;

        Object.assign(policy, {
            kind: "policy" as const,
            before,
        });

        const bind = (resource: Resource): BoundPolicy<Context, Resource> =>
            createBoundPolicy(policy, resource);

        policy.bind = bind;
        policy.with = bind;

        return policy;
    };
}

export function enforce<Context, Resource>(
    policy: PolicyDefinition<Context, Resource>,
    context: Context,
    resource: Resource,
    options?: EnforceOptions,
): Promise<void>;
export function enforce<Context>(
    policy: BoundPolicy<Context>,
    context: Context,
    options?: EnforceOptions,
): Promise<void>;
export function enforce<Context>(
    policy: CompositePolicy<Context>,
    context: Context,
    resource?: unknown,
    options?: EnforceOptions,
): Promise<void>;
export async function enforce<Context>(
    policy: Enforceable<Context>,
    context: Context,
    resource?: unknown,
    options?: EnforceOptions,
): Promise<void> {
    const allowed = await evaluatePolicy(policy, context, resource);
    if (allowed) return;
    throw resolveError(options);
}

export function and<Context>(
    ...policies: readonly [
        Enforceable<Context>,
        Enforceable<Context>,
        ...Enforceable<Context>[],
    ]
): CompositePolicy<Context> {
    return {
        kind: "composite",
        operator: "and",
        policies,
    };
}

export function or<Context>(
    ...policies: readonly [
        Enforceable<Context>,
        Enforceable<Context>,
        ...Enforceable<Context>[],
    ]
): CompositePolicy<Context> {
    return {
        kind: "composite",
        operator: "or",
        policies,
    };
}

function createBoundPolicy<Context, Resource>(
    policy: PolicyDefinition<Context, Resource>,
    resource: Resource,
): BoundPolicy<Context, Resource> {
    return {
        kind: "bound",
        policy,
        resource,
        async evaluate(context: Context): Promise<boolean> {
            return policy(context, resource);
        },
    };
}

async function evaluatePolicy<Context>(
    enforceable: Enforceable<Context>,
    context: Context,
    resource?: unknown,
): Promise<boolean> {
    if (isBoundPolicy(enforceable)) {
        return enforceable.evaluate(context);
    }

    if (isCompositePolicy(enforceable)) {
        return evaluateComposite(enforceable, context, resource);
    }

    if (resource === undefined) {
        throw new TypeError(
            "Resource is required when enforcing an unbound policy. Did you forget to provide it?",
        );
    }

    return enforceable(context, resource);
}

async function evaluateComposite<Context>(
    composite: CompositePolicy<Context>,
    context: Context,
    resource?: unknown,
): Promise<boolean> {
    if (composite.operator === "and") {
        for (const policy of composite.policies) {
            const allowed = await evaluatePolicy(policy, context, resource);
            if (!allowed) return false;
        }
        return true;
    }

    for (const policy of composite.policies) {
        const allowed = await evaluatePolicy(policy, context, resource);
        if (allowed) return true;
    }
    return false;
}

function resolveError(options?: EnforceOptions): Error {
    if (options?.error instanceof Error) return options.error;
    if (typeof options?.error === "function") {
        const result = options.error();
        if (result instanceof Error) return result;
    }
    const message = options?.message ?? "Not authorized";
    return new AuthorizationError(message);
}

function isBoundPolicy<Context>(
    enforceable: Enforceable<Context>,
): enforceable is BoundPolicy<Context> {
    return enforceable.kind === "bound";
}

function isCompositePolicy<Context>(
    enforceable: Enforceable<Context>,
): enforceable is CompositePolicy<Context> {
    return enforceable.kind === "composite";
}
