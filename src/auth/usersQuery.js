const query = `{
      id
      name
      email
      lastLogin
      joinedAt
      roles {
        id
        name
        title
        description
        permissions
        roles {
          id
          name
          title
          description
          permissions
          roles {
            id
            name
            title
            description
            permissions
            roles {
              id
              name
              title
              description
              permissions
              roles {
                id
                name
                title
                description
                permissions
              }
            }
          }
        }
      }
`;

module.exports = { userQuery: query };
