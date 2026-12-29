import { API } from '@/doc/api';

export const dynamic = 'force-static';
/** Pour Postman, Insomnia ou un générateur de code. */
export const GET = () => Response.json(API, { headers: { 'Content-Disposition': 'attachment; filename="8tickets-partenaires.openapi.json"' } });
