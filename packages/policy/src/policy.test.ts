import { describe, expect, it } from "vitest";
import { AuthorizationError, and, createPolicy, enforce, or } from "../src";

interface User {
    id: string;
    scopes?: string[];
}

interface Project {
    ownerId: string;
    leadId: string;
    stakeholderIds: string[];
}

interface Team {
    ownerId: string;
}

describe("policy", () => {
    const policy = createPolicy<User>();

    const isOwner = policy<Project>(async (user, project) => {
        return project.ownerId === user.id;
    });

    const isLead = policy<Project>((user, project) => {
        return project.leadId === user.id;
    });

    it("enforces a policy with provided resource", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-1",
            leadId: "user-2",
            stakeholderIds: [],
        };

        await expect(enforce(isOwner, user, project)).resolves.toBeUndefined();
    });

    it("throws when authorization fails", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-2",
            leadId: "user-3",
            stakeholderIds: [],
        };

        await expect(enforce(isOwner, user, project)).rejects.toBeInstanceOf(
            AuthorizationError,
        );
    });

    it("supports composite AND policies", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-1",
            leadId: "user-1",
            stakeholderIds: [],
        };

        await expect(
            enforce(and(isOwner, isLead), user, project),
        ).resolves.toBeUndefined();
    });

    it("short-circuits AND policies", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-2",
            leadId: "user-1",
            stakeholderIds: [],
        };

        const spyPolicy = policy<Project>(async () => {
            return false;
        });

        await expect(
            enforce(and(isOwner, spyPolicy), user, project),
        ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it("supports composite OR policies", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-2",
            leadId: "user-1",
            stakeholderIds: [],
        };

        await expect(
            enforce(or(isOwner, isLead), user, project),
        ).resolves.toBeUndefined();
    });

    it("short-circuits OR policies", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-1",
            leadId: "user-2",
            stakeholderIds: [],
        };

        const spyPolicy = policy<Project>(async () => {
            return true;
        });

        await expect(
            enforce(or(isOwner, spyPolicy), user, project),
        ).resolves.toBeUndefined();
    });

    it("runs before hook when provided", async () => {
        const policyWithBefore = createPolicy<User>({
            async before(user) {
                if (user.scopes?.includes("superuser")) return true;
                return null;
            },
        });

        const requiresOwner = policyWithBefore<Project>(async (user, project) => {
            return project.ownerId === user.id;
        });

        const project: Project = {
            ownerId: "owner",
            leadId: "lead",
            stakeholderIds: [],
        };

        const privileged: User = { id: "user", scopes: ["superuser"] };
        await expect(
            enforce(requiresOwner, privileged, project),
        ).resolves.toBeUndefined();

        const normalUser: User = { id: "other" };
        await expect(
            enforce(requiresOwner, normalUser, project),
        ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it("can bind resources for composite policies", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-2",
            leadId: "user-1",
            stakeholderIds: ["user-1"],
        };

        const teamPolicy = policy<Team>((u, team) => team.ownerId === u.id);

        const team: Team = { ownerId: "user-1" };

        const composite = and(isLead.bind(project), teamPolicy.bind(team));

        await expect(enforce(composite, user)).resolves.toBeUndefined();
    });

    it("throws descriptive error when resource missing", async () => {
        const user: User = { id: "user-1" };

        await expect(
            enforce(isOwner, user, undefined as unknown as Project),
        ).rejects.toThrowError(/Resource is required/);
    });

    it("allows overriding error message", async () => {
        const user: User = { id: "user-1" };
        const project: Project = {
            ownerId: "user-2",
            leadId: "user-3",
            stakeholderIds: [],
        };

        await expect(
            enforce(isOwner, user, project, { message: "Forbidden" }),
        ).rejects.toThrowError(/Forbidden/);
    });
});
