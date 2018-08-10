const { GraphQLServer } = require('graphql-yoga');
const { Prisma } = require('prisma-binding');
const Email = require('email-templates');
const { graphqlAuthenticationConfig, getUserId, getUser } = require('graphql-authentication');
const { GraphqlAuthenticationPrismaAdapter } = require('graphql-authentication-prisma');
const qatch = require('await-to-js').default;
const { permissions } = require('./permissions');
const { resolvers } = require('./resolvers');

const JWT_AUTH_SECRET = 'Ana is the most gorgeous woman in The Galaxy.';

const mailer = new Email({
  message: {
    from: 'me@example.com',
  },
});

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/graphql-authentication',
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: JWT_AUTH_SECRET,
  mailer,
  mailAppUrl: 'http://example.com',
});

const safelyGetUserId = (request) => {
  try { return getUserId({ request, graphqlAuthentication }); } catch(error) { return ''; }
};

const flattenPermissions = (user) => {
  const flattenedPerms = [];
  user.roles.forEach((role) => {
    role.permissions.forEach((permission) => {
      if(!flattenedPerms.find(p => p.id === permission.id)) flattenedPerms.push(permission);
    });
  });

  user.permissions = flattenedPerms;
};

const safelyGetUser = async (request) => {
  const userId = safelyGetUserId(request);
  const query = `
    query User($where: UserWhereUniqueInput!){
      user(where: $where) {
        id
        name
        roles {
          permissions {
            id
            name
            title
            description
          }
        }
      }
    }
  `;
  const variables = { where: { id: userId } };

  const [error, data] = await qatch(db.request(query, variables));
  if(error || !data || !data.user) {
    console.error(error);
    return null;
  }

  const user = data.user;
  flattenPermissions(user);

  return user;
};

const server = new GraphQLServer({
  typeDefs: 'src/schema/schema.graphql',
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
  middlewares: [permissions],
  context: ({ request, response }) => {
    const userId = safelyGetUserId(request);
    const user = userId ? safelyGetUser(request) : null;

    return {
      request,
      response,
      db,
      graphqlAuthentication,
      userId,
      user,
    };
  },
});
server.start(() => console.log('Server is running on localhost:4000'));
