// src/frontend_src/utilities/applicationProgrammingInterfaceKeyContainerLogic.ts

import type {
    ApplicationProgrammingInterfaceOrganization,
    ApplicationProgrammingInterface,
    ApplicationProgrammingInterfaceKeyContainer,
} from "../types";

export function getApplicationProgrammingInterfaceKeys(
    container: ApplicationProgrammingInterfaceKeyContainer,
    organization: ApplicationProgrammingInterfaceOrganization,
    applicationProgrammingInterface: ApplicationProgrammingInterface,
): string[] {
    const organizationKeys = container.applicationProgrammingInterfaceKeys?.[organization] ?? [];

    const organizationApplicationProgrammingInterfaceKeys = organizationKeys
        .filter(entry => entry.applicationProgrammingInterface === applicationProgrammingInterface && Boolean(entry.key))
        .map(entry => entry.key);

    return organizationApplicationProgrammingInterfaceKeys;
}
