const express = require('express');
const { applyMiddleware } = require('graphql-middleware');
const { makeExecutableSchema } = require('graphql-tools');
const { ApolloServer } = require('apollo-server-express');
const { importSchema } = require('graphql-import');
const path = require('path');
const { Prisma } = require('prisma-binding');
const nodemailer = require('nodemailer');
const postmarkTransport = require('nodemailer-postmark-transport');
const userAgentParser = require('ua-parser-js');
const { mergeTypes } = require('merge-graphql-schemas');
const fs = require('fs');

const { settings } = require('./utils.js');
const { generatePermissionsMiddleware, getUser } = require('./auth');
const { resolvers } = require('./resolvers');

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
};

const db = new Prisma({
  typeDefs: 'src/generated/prisma.graphql',
  endpoint: 'http://localhost:4466/powtown-graphql-api/v1',
});

const graphqlAuthentication = {
  // adapter: new AuthPrismaAdapter(),
  secret: settings.jwtAuthSecret,
  mailer,
  tokenCookieName: 'lapki_auth_token',
  mailAppUrl: settings.rootUrl,
  requiredConfirmedEmailForLogin: false,
};

// const prismaTypes = importSchema('# import * from "src/generated/prisma.graphql"');
// const myTypes = importSchema('# import * from "src/schema/schema.graphql"');
const typeDefs = importSchema(path.resolve('src/schema/schema.graphql'));
fs.writeFileSync(path.resolve('src/schema/generated_merged_typdefs.graphql'), typeDefs);
// const typeDefs = mergeTypes([prismaTypes, myTypes]);
const schema = makeExecutableSchema({
  // mergedTypes,
  typeDefs,
  resolvers,
  resolverValidationOptions: {
    requireResolversForResolveType: false,
  },
});

const permissionsMiddleware = generatePermissionsMiddleware();

const testMiddleware = {
  // Mutation: {
  //   createPost: async (resolve, parent, args, ctx, info) => {
  //     const doc = await resolve(parent, args, ctx, info);
  //
  //     if(args.data.bodyJson) {
  //       args.data.bodyJson.id = doc.id;
  //       return ctx.db.mutation.updatePost({
  //         where: { id: doc.id },
  //         data: {
  //           bodyJson: args.data.bodyJson,
  //         },
  //       }, info);
  //     }
  //     return doc;
  //   },
  // },
};

const schemaWithMiddleware = applyMiddleware(schema, permissionsMiddleware, testMiddleware);

const server = new ApolloServer({
  maxFieldSize: 10e+6,
  maxFileSize: 20e6,
  maxFiles: 10,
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
      settings,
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
