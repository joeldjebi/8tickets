const CLE = 'VOTRE_CLE';
const php = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** La même demande, prête à copier, dans les langues les plus courantes. */
export function exemples(verbe: 'POST' | 'GET', url: string, corps?: string): [nom: string, code: string][] {
  const simple = corps?.replace(/'/g, `'\\''`);
  const pose = verbe === 'POST';
  return [
    ['cURL', [`curl -X ${verbe} '${url}'`, `  -H 'Authorization: Bearer ${CLE}'`, ...(pose ? [`  -H 'Content-Type: application/json'`, `  -d '${simple}'`] : [])].join(' \\\n')],
    [
      'JavaScript',
      `const reponse = await fetch('${url}', {
  method: '${verbe}',
  headers: {
    Authorization: 'Bearer ${CLE}',${pose ? "\n    'Content-Type': 'application/json'," : ''}
  },${pose ? `\n  body: ${JSON.stringify(corps)},` : ''}
});
const resultat = await reponse.json();`,
    ],
    [
      'PHP',
      `$c = curl_init(${php(url)});
curl_setopt_array($c, [
  CURLOPT_RETURNTRANSFER => true,${pose ? `\n  CURLOPT_POST => true,\n  CURLOPT_POSTFIELDS => ${php(corps ?? '')},` : ''}
  CURLOPT_HTTPHEADER => [
    'Authorization: Bearer ${CLE}',${pose ? "\n    'Content-Type: application/json'," : ''}
  ],
]);
$resultat = json_decode(curl_exec($c), true);`,
    ],
    [
      'Python',
      `import requests

reponse = requests.${verbe.toLowerCase()}(
    ${JSON.stringify(url)},
    headers={
        "Authorization": "Bearer ${CLE}",${pose ? '\n        "Content-Type": "application/json",' : ''}
    },${pose ? `\n    data=${JSON.stringify(corps)}.encode("utf-8"),` : ''}
    timeout=10,
)
resultat = reponse.json()`,
    ],
    [
      'Dart (Flutter)',
      `import 'dart:convert';
import 'package:http/http.dart' as http;

final reponse = await http.${verbe.toLowerCase()}(
  Uri.parse(${JSON.stringify(url).replace(/\$/g, '\\$')}),
  headers: {
    'Authorization': 'Bearer ${CLE}',${pose ? "\n    'Content-Type': 'application/json'," : ''}
  },${pose ? `\n  body: ${JSON.stringify(corps).replace(/\$/g, '\\$')},` : ''}
);
final resultat = jsonDecode(utf8.decode(reponse.bodyBytes));`,
    ],
  ];
}
