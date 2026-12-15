import { controlsFitInline } from '../computer/helpers.ts';

export const createAgentClient = (url: string, token: string) => {
  const call = async (action: string, data: Record<string, unknown> = {}) => {
    try {
      const response = await fetch(`${url}/api/agent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, ...data }),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(String(result.error ?? 'Tool failed.'));
      const approval = result.approval as Record<string, unknown> | undefined;
      const page = (result.page ?? approval?.page) as
        | { screenshot?: string; controls?: unknown[] }
        | undefined;
      const { screenshot, controls, ...metadata } = page ?? {};
      // The stored approval keeps the exact evidence. Keep long control lists out of
      // both agent-facing copies, including snapshots attached to action results.
      const description =
        controls && !controlsFitInline(controls)
          ? {
              ...metadata,
              controlCount: controls.length,
              readControls:
                'Call pitchcrew_computer_inspect with controlsOnly: true and follow nextCursor for all controls on the current page.',
            }
          : { ...metadata, ...(controls ? { controls } : {}) };
      const image =
        action === 'chat_attachment'
          ? (result.image as { data: string; mimeType: string } | undefined)
          : undefined;
      const { image: _image, ...attachmentResult } = result;
      // Browser screenshots go to agents only on explicit inspection. User approval previews
      // use the stored screenshot. Image blocks keep base64 out of text and structured results.
      const browserImage =
        action === 'computer_inspect' && data.includeImage === true && screenshot;
      const described = page
        ? approval
          ? { ...result, approval: { ...approval, page: description } }
          : { ...result, page: description }
        : image
          ? attachmentResult
          : result;
      return {
        content: [
          { type: 'text' as const, text: JSON.stringify(described) },
          ...(browserImage
            ? [{ type: 'image' as const, data: browserImage, mimeType: 'image/jpeg' }]
            : []),
          ...(image
            ? [{ type: 'image' as const, data: image.data, mimeType: image.mimeType }]
            : []),
        ],
        structuredContent: described,
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          { type: 'text' as const, text: error instanceof Error ? error.message : 'Tool failed.' },
        ],
      };
    }
  };
  return call;
};
export type AgentCall = ReturnType<typeof createAgentClient>;
