/** Asks the engine. It throws a sentence for the person. */
export async function send(to: string, body: object, stop?: AbortSignal): Promise<Response> {
  const answer = await fetch(`/api/dashboard/${to}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: stop,
  }).catch((error: unknown) => {
    if (stop?.aborted) throw error;
    throw new Error('The canvas has stopped, so nothing was saved.');
  });
  if (!answer.ok) throw new Error((await answer.text()) || 'The file could not be made.');
  return answer;
}
