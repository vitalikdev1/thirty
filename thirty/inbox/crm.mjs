export async function session(headers, settings, request) {
  const origin = new URL(settings.CRM_ORIGIN).origin;
  const cookie = headers.cookie
    ?.split(/;\s*/)
    .find((value) => value.startsWith('__Host-twenty-session='));
  if (
    !cookie ||
    headers['x-twenty-session-cookie'] !== '1' ||
    (headers.origin && headers.origin !== origin) ||
    (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin')
  )
    return;

  async function query(path, query, variables) {
    const response = await request(origin + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        cookie,
        origin,
        'x-twenty-session-cookie': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) return;
    const result = await response.json();
    if (!result.errors?.length) return result.data;
  }
  const user = (
    await query(
      '/metadata',
      `query ThirtySession {
    currentUser { id currentWorkspace { id activationStatus } workspaceMember { id } }
  }`,
    )
  )?.currentUser;
  if (
    !user?.id ||
    user.currentWorkspace?.activationStatus !== 'ACTIVE' ||
    !user.workspaceMember?.id ||
    user.currentWorkspace?.id !== settings.WORKSPACE_ID
  )
    return;
  if (
    settings.OPERATOR_IDS &&
    !settings.OPERATOR_IDS.split(',')
      .map((value) => value.trim())
      .includes(user.id)
  )
    return;

  async function people(filter, first = 20) {
    const data = await query(
      '/graphql',
      `query ThirtyPeople($filter: PersonFilterInput!, $first: Int!) {
      people(filter:$filter,first:$first) { edges { node { id name {firstName lastName} } } }
    }`,
      { filter, first },
    );
    if (!data?.people) throw new Error('People unavailable');
    return data.people.edges.map(({ node }) => ({
      id: node.id,
      name:
        [node.name?.firstName, node.name?.lastName].filter(Boolean).join(' ') ||
        node.id,
    }));
  }
  return {
    id: user.id,
    search(term) {
      return people({
        and: term
          .split(/\s+/)
          .slice(0, 5)
          .map((word) => ({
            or: ['firstName', 'lastName'].map((field) => ({
              name: { [field]: { ilike: '%' + word + '%' } },
            })),
          })),
      });
    },
    async visible(ids) {
      const results = new Map();
      for (let index = 0; index < ids.length; index += 50) {
        for (const person of await people(
          { id: { in: ids.slice(index, index + 50) } },
          50,
        ))
          results.set(person.id, person);
      }
      return results;
    },
  };
}
