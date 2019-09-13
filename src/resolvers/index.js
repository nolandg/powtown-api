const reCAPTCHA = require('recaptcha2');
const qatch = require('await-to-js').default;
const { visit } = require('graphql');
const { GraphQLUpload } = require('apollo-server');
const { forwardTo: forwardToPrisma } = require('prisma-binding');
const { RichRenderer } = require('lapki/build/lib/components/RichEditor/RichRenderer'); // eslint-disable-line import/no-extraneous-dependencies
const ReactDOMServer = require('react-dom/server');
const React = require('react');
const { StaticRouter } = require('react-router-dom');
const striptags = require('striptags');
const sendgridClient = require('@sendgrid/client');
const _ = require('lodash');
const sgMail = require('@sendgrid/mail');
const { Parser } = require('json2csv');
const moment = require('moment');
// const fetch = require('node-fetch');

const iCompassResolvers = require('./iCompass');
const { mutations: authMutations } = require('../auth/mutations');
const { hydratePermissionsByName, getPermissions } = require('../auth/permissions');
const { mutations: fileMutations, resolverWithFiles } = require('./files');
const { mutations: dbMutations } = require('./db');
const { queries: searchQueries } = require('./search');

const forwardToPrismaDb = forwardToPrisma('db');

// const REQUEST_DELAY = 1;
// const delayPromise = (promise, time) => Promise.all([
//   promise,
//   new Promise(resolve => setTimeout(resolve, time)),
// ]).then(([response]) => response);

function forward(...args) {
  return forwardToPrismaDb(...args);
  // return delayPromise(forwardToPrismaDb(...args), REQUEST_DELAY);
}

const buildEmailBody = (formData, formTitle, fields) => {
  let html = '';

  _.forEach(fields, (field, name) => {
    const value = formData[name];
    let rendered;

    if (value === undefined) {
      rendered = '< none >';
    } else if (field.type === 'files') {
      rendered = value.reduce((acc, file) => `${acc}<br /><a href="${file.url}">${file.name}</a>`, '');
    } else if (field.type === 'boolean') {
      rendered = value ? 'True' : 'False';
    } else {
      rendered = value;
    }

    rendered = rendered.replace(/(\r\n|\n|\r)/gm, '<br />');

    html += `<b>${field.label}:</b><br /><span>${rendered}</span><br /><br />`;
  });

  html += '----- End of submitted form information -----';

  return html;
};

// const filesToAttachments = async (files, fieldName) => {
//   const promises = files.map((file, index) => {
//     fetch(file.url)
//       .then(res => res.buffer())
//       .then(buffer => {
//         return {
//           content: Buffer.from(csv).toString('base64'),
//           filename: `Submissions for ${formTitle}.csv`,
//           type: 'text/csv',
//           disposition: 'attachment',
//           contentId: 'submissions',
//         }
//       });
//   });
// }

const sendForm = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const { formData, formTitle, formName, captcha, toEmails, fields } = args.data;

  console.log('Start send for: ##############');
  console.log('formData: ', formData);
  console.log('fields: ', fields);

  const recaptcha = new reCAPTCHA({ // eslint-disable-line new-cap
    siteKey: ctx.settings.googleCaptchaSiteKey,
    secretKey: ctx.settings.googleCaptchaSecretKey,
  });
  sendgridClient.setApiKey(ctx.settings.sendgrid.apiKey);
  sgMail.setApiKey(ctx.settings.sendgrid.apiKey);

  const [captchaError] = await qatch(recaptcha.validate(captcha));
  if (captchaError) { console.error('Send form captcha failed:', captchaError); reject(new Error('Captcha failed')); return; }

  // Validate to email addresses
  toEmails.filter((email) => {
    if (email === 'noland.germain@gmail.com') return true;
    if (_.endsWith('@powellriver.ca')) return true;
    return false;
  });

  // Save resonse to DB
  const [dbError] = await qatch(ctx.db.mutation.createFormSubmission({
    data: {
      data: formData,
      formName,
      formTitle,
      fields,
    },
  }));
  if (dbError) { console.error('Failed to save form submission to DB:', dbError); reject(new Error('Database save failed')); return; }

  const html = buildEmailBody(formData, formTitle, fields);
  const cityHtml = `
    You have received a new submission of the online form "${formTitle}".
    The submitted information is below and an Excel file with all submissions to date is attached to this email.<br /><br />${html}
  `;
  const confirmationHtml = `
    Hello,<br /><br />You recently submitted the online form "${formTitle}" to the City of Powell River. 
    As a confirmation, the information you submitted is copied below.<br /><br />${html}
  `;

  // Get all previous submissions
  const [allSubmissionsError, allSubmissions] = await qatch(ctx.db.query.formSubmissions({
    where: { formName },
    orderBy: 'createdAt_ASC',
  }, '{id data formName formTitle fields createdAt}'));
  if (allSubmissionsError) { console.error('Failed to get previous form submissions from DB:', allSubmissionsError); reject(new Error('Database query failed')); return; }

  // Build CSV

  const csvFields = [];
  csvFields.push({
    label: 'Date Submitted',
    value: row => moment(row.createdAt).format('MMM D, YYYY, h:mm:ssa'),
  });
  _.forEach(fields, (field, name) => {
    csvFields.push({
      label: field.label,
      value: (row) => {
        const value = row.data[name];

        let rendered;
        if (value === undefined) {
          rendered = '< none >';
        } else if (field.type === 'files') {
          rendered = value.reduce((acc, file) => `${acc}${acc ? '\r\n' : ''}${file.name}: ${file.url}`, '');
        } else if (field.type === 'boolean') {
          rendered = value ? 'True' : 'False';
        } else {
          rendered = value;
        }

        return rendered;
      },
    });
  });
  const json2csvParser = new Parser({ fields: csvFields });
  const csv = json2csvParser.parse(allSubmissions);

  // Send email to admins
  const msg = {
    to: toEmails,
    from: 'Online Forms <no-reply.online-forms@powellriver.ca>',
    subject: `Online Submission of "${formTitle}"`,
    text: 'View your online form submission with an HTML-capable email client',
    html: cityHtml,
    attachments: [{
      content: Buffer.from(csv).toString('base64'),
      filename: `Submissions for ${formTitle}.csv`,
      type: 'text/csv',
      disposition: 'attachment',
      contentId: 'submissions',
    }],
  };
  const [sendError] = await qatch(sgMail.send(msg));
  if (sendError) {
    console.error('Error sending form email:', sendError);
    console.error(sendError.response.body);
    reject(new Error('Error sending form by email.'));
    return;
  }

  // Send confirmation email
  if (formData.email) {
    const confirmationMsg = {
      to: formData.email,
      from: 'City of Powell River Online Forms <no-reply.online-forms@powellriver.ca>',
      subject: `Confirmation of "${formTitle}"`,
      text: 'Your submission has been confirmed',
      html: confirmationHtml,
    };
    sgMail.send(confirmationMsg);
  }

  console.log('Sent form.', args);
  resolve({ result: 'success' });
});

const createMenuItem = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const [createItemError, newItem] = await qatch(ctx.db.mutation.createMenuItem(args, info));
  if (createItemError) { reject(createItemError); return; }

  const { data: { item: parentItemInput } } = args;

  if (!parentItemInput) {
    // No parent item, nothing else to do
    resolve(newItem);
    return;
  }

  // We are creating an item who has a parent item
  // so we need to add this item to the parent item items list
  const updateParentArgs = {
    where: { id: parentItemInput.connect.id },
    data: {
      items: { connect: [{ id: newItem.id }] },
    },
  };
  const [updateParentError] = await qatch(ctx.db.mutation.updateMenuItem(updateParentArgs, '{id}'));
  if (updateParentError) { reject(updateParentError); return; }

  resolve(newItem);
});

const renderPostBodyHtml = (bodyJson) => {
  let html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StaticRouter, { location: '/', context: {} },
      React.createElement(RichRenderer, { json: bodyJson })),
  );
  // Add spaces around tags so that when they're removed, the words don't mush
  html = html.replace(/</g, ' <');
  html = html.replace(/>/g, '> ');
  // Replace char codes with spaces to avoid mangling the words they're next too
  html = html.replace(/&[a-z0-9#]+;/gi, ' ');

  const plainText = striptags(html);
  return plainText;
};

const transformPostBodyHtmlArgs = (args) => {
  if (args.data.bodyJson) {
    args.data.bodyHtml = renderPostBodyHtml(args.data.bodyJson);
  }
  return args;
};

const updatePost = (parent, args, ctx, info) => {
  args = transformPostBodyHtmlArgs(args);
  return resolverWithFiles('updatePost', { oneFields: ['coverImage'], manyFields: ['files', 'images'] })(parent, args, ctx, info);
};

const createPost = (parent, args, ctx, info) => {
  args = transformPostBodyHtmlArgs(args);
  return resolverWithFiles('createPost', { oneFields: ['coverImage'], manyFields: ['files', 'images'], connectUser: true })(parent, args, ctx, info);
};

const subscribeToEmailList = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  sendgridClient.setApiKey(ctx.settings.sendgrid.apiKey);

  // Create the recipient
  const recipRequest = {
    body: [{ email: args.email }],
    method: 'POST',
    url: '/v3/contactdb/recipients',
  };
  const [recipError, recipResponse] = await qatch(sendgridClient.request(recipRequest));
  if (recipError) { reject(recipError); return; }

  const recipId = _.get(recipResponse, '[1].persisted_recipients[0]');
  if (!recipId) {
    reject(new Error('Could not save any recipients.'));
    return;
  }

  // Add recipient to lists
  const promises = args.lists.map(async (listId) => {
    const listRequest = {
      method: 'POST',
      url: `/v3/contactdb/lists/${listId}/recipients/${recipId}`,
    };
    return sendgridClient.request(listRequest);
  });
  Promise.all(promises).then((response) => {
    resolve({ ok: true });
    setTimeout(() => resolve({ ok: true }), 3000);
  })
    .catch((error) => {
      reject(error);
      console.error('Error adding recipient to list: ', error);
    });
});

const users = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  // This doesn't work, seems to just set the selection set to null instead of deleting it
  info.operation = visit(info.operation, {
    SelectionSet(node, key, nodeParent, path, ancestors) {
      if (nodeParent.name && nodeParent.name.value === 'permissions') {
        return null;
      }
      return undefined;
    },
  });
  // delete info.operation.selectionSet.selections['0'].selectionSet.selections[2].selectionSet.selections[1].selectionSet;
  const [error, result] = await qatch(ctx.db.query.users(args, info));
  if (error) { reject(error); return; }


  if (result && result[0] && result[0].permissions) {
    result.forEach((user) => { user.permissions = hydratePermissionsByName(user.permissions); });
  }
  resolve(result);
});

const resolvers = {
  Upload: GraphQLUpload,
  Query: {
    ...searchQueries,

    currentUser: async (root, args, ctx, info) => {
      const user = ctx.user;
      return user;
    },

    post: forward,
    posts: forward,
    postsConnection: forward,

    user: forward,
    users: forward,
    usersConnection: forward,

    role: forward,
    roles: forward,
    rolesConnection: forward,
    permissions: () => getPermissions(),

    menu: forward,
    menus: forward,
    menusConnection: forward,
    menuItem: forward,
    menuItems: forward,
    menuItemsConnection: forward,

    timelineItem: forward,
    timelineItems: forward,
    timelineItemsConnection: forward,

    ...iCompassResolvers,
  },
  Mutation: {
    ...authMutations,
    ...dbMutations,
    ...fileMutations,

    subscribeToEmailList,
    sendForm,

    createRole: forward,
    updateRole: forward,
    deleteRole: forward,

    createUser: forward,
    updateUser: forward,
    deleteUser: forward,

    createMenu: forward,
    updateMenu: forward,
    deleteMenu: forward,
    createMenuItem,
    updateMenuItem: forward,
    deleteMenuItem: forward,

    createTimelineItem: resolverWithFiles('createTimelineItem', { oneFields: ['photo'] }),
    updateTimelineItem: resolverWithFiles('updateTimelineItem', { oneFields: ['photo'] }),
    deleteTimelineItem: forward,

    createPost,
    updatePost,
    deletePost: forward,
  },
};

module.exports = { resolvers };
