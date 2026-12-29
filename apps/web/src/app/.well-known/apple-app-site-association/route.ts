/** iPhone ouvre les liens d'un événement dans l'app 8Tickets. Les billets, eux, restent dans le navigateur. */
export function GET() {
  return Response.json({
    applinks: { details: [{ appIDs: ['PXVBM79B5Q.com.8tickets.ios'], components: [{ '/': '/evenement/*' }] }] },
  });
}
