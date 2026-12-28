export type CoachIdentity = {
  name: string;
  leader: boolean;
  supervisor: string;
  region: string;
  account: string;
  members: string[];
  transfer: string;
};

export type CoachOrganization = {
  entries: CoachIdentity[];
  revision: number;
};

export function identity(entries: CoachIdentity[], name: string): CoachIdentity {
  return (
    entries.find((item) => item.name === name.trim()) ?? {
      name: name.trim(),
      leader: false,
      supervisor: '',
      region: '',
      account: '',
      members: [],
      transfer: '',
    }
  );
}

export function supervisorName(entries: CoachIdentity[], name: string) {
  const item = identity(entries, name);
  return item.supervisor || (item.leader ? item.name : '');
}
