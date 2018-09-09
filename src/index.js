const express = require('express');
const { applyMiddleware } = require('graphql-middleware');
const { makeExecutableSchema } = require('graphql-tools');
const { ApolloServer } = require('apollo-server-express');
const { importSchema } = require('graphql-import');
const path = require('path');
const { Prisma } = require('prisma-binding');
const { graphqlAuthenticationConfig } = require('graphql-authentication');
const { GraphqlAuthenticationPrismaAdapter } = require('graphql-authentication-prisma');
const nodemailer = require('nodemailer');
const postmarkTransport = require('nodemailer-postmark-transport');
const userAgentParser = require('ua-parser-js');

const { getSettings } = require('./utils.js');
const { generatePermissionsMiddleware, getUser } = require('./permissions');
const { resolvers } = require('./resolvers');

const settings = getSettings();

const postmarkTransporter = nodemailer.createTransport(postmarkTransport({
  auth: {
    apiKey: settings.postmarkApiToken,
  },
}));

const mailer = {
  message: {
    from: 'noland@advancedwebapps.ca',
    templateModel: {
      product_name: 'Powell River City Website',
      product_url: 'https://powellriver.ca',
      sender_name: 'Powell River City Website Bot',
      company_name: 'City of Powell River',
      company_address: '6910 Duncan St; Powell River, BC; V8A 1V4',
    },
  },
  transport: postmarkTransporter,
  rootUrl: settings.rootUrl,
};

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});

const graphqlAuthentication = graphqlAuthenticationConfig({
  adapter: new GraphqlAuthenticationPrismaAdapter(),
  secret: settings.jwtAuthSecret,
  mailer,
  tokenExchangeScheme: 'cookie', // vs 'header'
  tokenCookieName: 'lapki_auth_token',
  mailAppUrl: settings.rootUrl,
});

const typeDefs = importSchema(path.resolve('src/schema/schema.graphql'));
const schema = makeExecutableSchema({
  typeDefs,
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
});
const permissionsMiddleware = generatePermissionsMiddleware();
const testMiddleware = {
  Post: {
    title: async (resolve, parent, args, ctx, info) => {
      let fieldValue = await resolve(parent, args, ctx, info);
      fieldValue += '';
      return fieldValue;
    },
  },
};
const schemaWithMiddleware = applyMiddleware(schema, permissionsMiddleware, testMiddleware);

const server = new ApolloServer({
  schema: schemaWithMiddleware,
  context: async ({ req: request, res: response }) => {
    const user = await getUser(request, db, graphqlAuthentication);
    const userAgent = userAgentParser(request.headers['user-agent']);

    graphqlAuthentication.mailer.message = {
      ...graphqlAuthentication.mailer.message,
      to: user.email,
    };
    graphqlAuthentication.mailer.message.templateModel = {
      ...graphqlAuthentication.mailer.message.templateModel,
      operating_system: userAgent.os.name,
      browser_name: userAgent.browser.name,
      name: user.name,
    };

    return {
      request,
      response,
      db,
      graphqlAuthentication,
      user,
    };
  },
});

const app = express();

server.applyMiddleware({
  app,
  cors: {
    origin: settings.origin,
    credentials: true,
    allowedHeaders: ['Authorization', 'Origin', 'X-Requested-With', 'Content-Type', 'Accept'],
  },
});


app.listen({ port: 4000 }, () => console.log(`Server ready at http://localhost:4000${server.graphqlPath}`));
