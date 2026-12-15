import { currentUser } from '@/lib/http';
import { apiHandler, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    return ok({
      user: user
        ? { id: user.id, email: user.email, display_name: user.display_name, roles: user.roles, permissions: user.permissions, active_role_context: user.active_role_context, account_state: user.account_state }
        : null,
    });
  });
}
